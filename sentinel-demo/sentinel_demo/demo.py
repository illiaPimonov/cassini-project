"""Run the demo from demo/sentinel2/: change contour -> zone -> event -> synthetic sound via the collector -> link.

Every step converges when repeated: zone and event have deterministic UUIDv5 ids (201 first, 200 after),
the observation has a deterministic ingest key (device + platform time) and the link is idempotent. A rerun,
also after an interrupted run, therefore ends with exactly one zone, one event and one linked observation.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import subprocess
import sys
import tempfile
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests
from shapely.geometry import shape

from . import config
from .change import ChangeResult, change_polygon, read_scene

log = logging.getLogger("sentinel_demo")


class DemoError(RuntimeError):
    pass


class Interrupted(RuntimeError):
    """Raised by SENTINEL_DEMO_STOP_AFTER=<step> to simulate a crash (used by the verify script and tests)."""


@dataclass(frozen=True)
class DemoIds:
    zone: uuid.UUID
    event: uuid.UUID
    device: str


def demo_ids(manifest: dict) -> DemoIds:
    """Deterministic ids: scenario, source, scene ids, bbox, CRS and algorithm version."""
    key = "|".join([
        config.SCENARIO, manifest["source"], *(s["id"] for s in manifest["scenes"]),
        ",".join(f"{v:.6f}" for v in manifest["bbox"]), manifest["crs"], f"alg{config.ALGORITHM_VERSION}",
    ])
    zone = uuid.uuid5(config.NAMESPACE, "zone|" + key)
    return DemoIds(zone=zone, event=uuid.uuid5(config.NAMESPACE, "event|" + key), device=f"sentinel-demo-{zone.hex[:12]}")


def load(data_dir: Path) -> tuple[dict, ChangeResult | None]:
    manifest_path = data_dir / "manifest.json"
    if not manifest_path.exists():
        raise DemoError(f"{manifest_path} not found; run `fetch --source earth-search` first.")
    manifest = json.loads(manifest_path.read_text())
    roles = {s["role"]: s for s in manifest["scenes"]}
    before, after = read_scene(roles["before"], data_dir), read_scene(roles["after"], data_dir)
    return manifest, change_polygon(before, after, min_area_m2=config.MIN_AREA_M2)


def zone_body(manifest: dict, change: ChangeResult, ids: DemoIds) -> dict:
    scenes = {s["role"]: s for s in manifest["scenes"]}
    synthetic = bool(manifest["synthetic"])
    return {
        "id": str(ids.zone),
        "geometry": change.geometry,
        "kind": "snow",
        "observedAt": scenes["after"]["datetime"],
        "hypothesis": config.HYPOTHESIS_SIMULATED if synthetic else config.HYPOTHESIS_REAL,
        "provenance": {
            "scenario": config.SCENARIO,
            "source": manifest["source"],
            "sceneIds": [scenes["before"]["id"], scenes["after"]["id"]],
            "dates": [scenes["before"]["datetime"], scenes["after"]["datetime"]],
            "bbox": manifest["bbox"],
            "crs": manifest["crs"],
            "resolutionM": manifest["resolution"],
            "method": "snow: SCL=11 or NDSI>0.4; excluded SCL 0,1,3,8,9,10; largest change component",
            "synthetic": synthetic,
            "algorithmVersion": config.ALGORITHM_VERSION,
            "changedPixels": change.pixels,
            "areaM2": change.area_m2,
            **({"attribution": manifest["attribution"]} if manifest.get("attribution") else {}),
        },
    }


def incident_title(zone_id: uuid.UUID) -> str:
    """`Incident <8 hex>`: looks like a random hash but is stable for the zone, so reruns create no duplicates."""
    return f"{config.INCIDENT_PREFIX} {hashlib.sha256(str(zone_id).encode()).hexdigest()[:8]}"


def event_body(zone: dict, ids: DemoIds) -> dict:
    """The incident of the zone (one per zone)."""
    return {"id": str(ids.event), "title": incident_title(ids.zone), "occurredAt": zone["observedAt"], "zoneId": str(ids.zone),
            "note": config.NOTE}


def platform_message(fixture: dict, at: str, lon: float, lat: float) -> dict:
    """The mock_v2 platform message moved by whole hours to the after-scene time and placed in the zone."""
    def parse(iso: str) -> datetime:
        return datetime.fromisoformat(iso.replace("Z", "+00:00"))

    target = parse(at).replace(minute=0, second=0, microsecond=0)
    shift = timedelta(hours=round((target - parse(fixture["platformAt"])).total_seconds() / 3600))

    def move(iso: str) -> str:
        return (parse(iso) + shift).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"

    value = json.loads(json.dumps(fixture["rawPayload"]))
    value["messageDateUtc"] = move(value["messageDateUtc"])
    value["dopplerPosition"] |= {"dateUtc": move(value["dopplerPosition"]["dateUtc"]),
                                 "latitude": round(lat, 5), "longitude": round(lon, 5)}
    return {"at": move(fixture["platformAt"]), "value": value}


class Api:
    def __init__(self, base: str):
        self.base = base.rstrip("/")
        self.http = requests.Session()

    def call(self, method: str, path: str, ok: tuple[int, ...], **kw) -> dict:
        r = self.http.request(method, self.base + path, timeout=60, **kw)
        if r.status_code not in ok:
            raise DemoError(f"{method} {path}: {r.status_code} {r.text[:500]}")
        return r.json() if r.content else {}

    def observation_of(self, device: str) -> str | None:
        cursor = None
        while True:
            params = {"simulated": "true", "limit": 200} | ({"cursor": cursor} if cursor else {})
            page = self.call("GET", "/observations", (200,), params=params)
            mine = [o["id"] for o in page["items"] if o["deviceExternalId"] == device]
            if mine:
                return mine[0]
            cursor = page.get("nextCursor")
            if not cursor:
                return None


def collector_command() -> list[str]:
    return (os.environ.get("SENTINEL_COLLECTOR") or f"{sys.executable} -m cassini_collector").split()


def replay(message: dict, device: str, api_url: str) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        env = os.environ | {"CASSINI_API_URL": api_url, "COLLECTOR_QUEUE": str(Path(tmp) / "outbox.sqlite3")}
        out = subprocess.run(
            [*collector_command(), "replay", "--device", device, "--asset", "payload", "--max-wait", "120"],
            input=json.dumps(message) + "\n", capture_output=True, text=True, env=env, timeout=300,
            cwd=os.environ.get("SENTINEL_COLLECTOR_CWD"))
    if out.returncode != 0 or '"pending": 0, "review": 0' not in out.stdout:
        raise DemoError(f"collector replay failed ({out.returncode}): {out.stdout[-500:]} {out.stderr[-1000:]}")


def _checkpoint(step: str) -> None:
    if os.environ.get("SENTINEL_DEMO_STOP_AFTER") == step:
        raise Interrupted(f"stopped after {step} (SENTINEL_DEMO_STOP_AFTER)")


def run(data_dir: Path, api_url: str, fixture_path: Path, web_url: str = "http://localhost:3000") -> dict:
    manifest, change = load(data_dir)
    if change is None:
        raise DemoError(f"no snow change of at least {config.MIN_AREA_M2} m2 between the two scenes; "
                        "nothing was created.")
    ids = demo_ids(manifest)
    api = Api(api_url)

    zone = zone_body(manifest, change, ids)
    api.call("POST", "/zones", (200, 201), json=zone)
    log.info("zone %s (%d changed pixels, %.0f m2)", ids.zone, change.pixels, change.area_m2)
    _checkpoint("zone")

    api.call("POST", "/events", (200, 201), json=event_body(zone, ids))
    log.info("event %s", ids.event)
    _checkpoint("event")

    observation = api.observation_of(ids.device)
    if observation is None:
        centre = shape(change.geometry).representative_point()
        replay(platform_message(json.loads(fixture_path.read_text()), zone["observedAt"], centre.x, centre.y),
               ids.device, api_url)
        observation = api.observation_of(ids.device)
        if observation is None:
            raise DemoError(f"the collector delivered nothing for device {ids.device}")
    log.info("observation %s (device %s)", observation, ids.device)
    _checkpoint("sound")

    api.call("PUT", f"/events/{ids.event}/observations/{observation}", (200,))
    return {"zoneId": str(ids.zone), "eventId": str(ids.event), "observationId": observation,
            "source": manifest["source"], "synthetic": manifest["synthetic"],
            "sceneIds": zone["provenance"]["sceneIds"], "changedPixels": change.pixels,
            "incidentUrl": f"{web_url.rstrip('/')}/incidents/{ids.event}"}


RESET_SQL = """
WITH z AS (SELECT id FROM zones WHERE provenance->>'scenario' = %(scenario)s),
     e AS (SELECT id FROM ingest.field_events WHERE zone_id IN (SELECT id FROM z)),
     unlinked AS (UPDATE ingest.observations SET field_event_id = NULL
                  WHERE field_event_id IN (SELECT id FROM e) RETURNING id),
     events AS (DELETE FROM ingest.field_events WHERE id IN (SELECT id FROM e) RETURNING id)
SELECT (SELECT count(*) FROM z), (SELECT count(*) FROM events), (SELECT count(*) FROM unlinked)
"""


def reset(database_url: str) -> dict:
    """Remove this scenario's zones and events (found by provenance); demo observations stay, unlinked."""
    import psycopg

    with psycopg.connect(database_url) as conn:
        zones, events, unlinked = conn.execute(RESET_SQL, {"scenario": config.SCENARIO}).fetchone()
        conn.execute("DELETE FROM zones WHERE provenance->>'scenario' = %(scenario)s", {"scenario": config.SCENARIO})
    return {"zonesDeleted": zones, "eventsDeleted": events, "observationsUnlinked": unlinked}
