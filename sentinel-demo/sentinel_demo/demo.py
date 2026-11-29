"""Run a demo case: change contour -> zone -> incident -> synthetic sound via the collector -> link.

Ten Crimea cases in demo/sentinel2/crimea-NN/: a synthetic patch on a real frame, 1-3 sound packets per incident.
Every step converges when repeated: zone and incident have deterministic UUIDv5 ids (201 first, 200 after),
each observation has a deterministic ingest key (device + platform time) and the link is idempotent. A rerun,
also after an interrupted run, therefore ends with exactly the same zones, incidents and linked observations.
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
from pathlib import Path

import requests
from shapely.geometry import shape

from . import config, scenarios, sound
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


def demo_ids(manifest: dict) -> DemoIds:
    """Deterministic ids: scenario (and case), source, scene ids, bbox, CRS and algorithm version."""
    key = "|".join([
        manifest["scenario"], manifest["case"],
        manifest["source"], *(s["id"] for s in manifest["scenes"]),
        ",".join(f"{v:.6f}" for v in manifest["bbox"]), manifest["crs"], f"alg{config.ALGORITHM_VERSION}",
    ])
    zone = uuid.uuid5(config.NAMESPACE, "zone|" + key)
    return DemoIds(zone=zone, event=uuid.uuid5(config.NAMESPACE, "event|" + key))


def load(data_dir: Path) -> tuple[dict, ChangeResult | None]:
    manifest_path = data_dir / "manifest.json"
    if not manifest_path.exists():
        raise DemoError(f"{manifest_path} not found; run `fetch` first.")
    manifest = json.loads(manifest_path.read_text())
    roles = {s["role"]: s for s in manifest["scenes"]}
    before, after = read_scene(roles["before"], data_dir), read_scene(roles["after"], data_dir)
    return manifest, change_polygon(before, after, min_area_m2=config.MIN_AREA_M2, kind=manifest.get("kind", "snow"))


METHODS = {
    "snow": "snow: SCL=11 or NDSI>0.4; excluded SCL 0,1,3,8,9,10; largest change component",
    "water": "water: SCL=6 or NDWI>0.2; excluded SCL 0,1,3,8,9,10; largest change component",
    "vegetation": "vegetation: NDVI>0.4, not water; excluded SCL 0,1,3,8,9,10; largest change component",
}


def zone_body(manifest: dict, change: ChangeResult, ids: DemoIds) -> dict:
    scenes = {s["role"]: s for s in manifest["scenes"]}
    synthetic = bool(manifest["synthetic"])
    kind = manifest["kind"]
    extra = {k: manifest[k] for k in ("case", "place", "previews") if manifest.get(k)}
    if scenes["after"].get("sourceSceneId"):
        extra["sourceSceneId"] = scenes["after"]["sourceSceneId"]
    return {
        "id": str(ids.zone),
        "geometry": change.geometry,
        "kind": kind,
        "observedAt": scenes["after"]["datetime"],
        "hypothesis": config.HYPOTHESIS_SIMULATED if synthetic else config.HYPOTHESIS_REAL.format(what=config.KIND_NAMES[kind]),
        "provenance": {
            "scenario": manifest["scenario"],
            "source": manifest["source"],
            "sceneIds": [scenes["before"]["id"], scenes["after"]["id"]],
            "dates": [scenes["before"]["datetime"], scenes["after"]["datetime"]],
            "bbox": manifest["bbox"],
            "crs": manifest["crs"],
            "resolutionM": manifest["resolution"],
            "method": METHODS[kind],
            "synthetic": synthetic,
            "algorithmVersion": config.ALGORITHM_VERSION,
            "changedPixels": change.pixels,
            "areaM2": change.area_m2,
            **({"attribution": manifest["attribution"]} if manifest.get("attribution") else {}),
            **extra,
        },
    }


def incident_title(zone_id: uuid.UUID) -> str:
    """`Incident <8 hex>`: looks like a random hash but is stable for the zone, so reruns create no duplicates."""
    return f"{config.INCIDENT_PREFIX} {hashlib.sha256(str(zone_id).encode()).hexdigest()[:8]}"


def event_body(zone: dict, ids: DemoIds) -> dict:
    """The incident of the zone (one per zone)."""
    return {"id": str(ids.event), "title": incident_title(ids.zone), "occurredAt": zone["observedAt"], "zoneId": str(ids.zone),
            "note": config.NOTE_TEMPLATE.format(what=config.KIND_NAMES[zone["kind"]])}


class Api:
    def __init__(self, base: str):
        self.base = base.rstrip("/")
        self.http = requests.Session()

    def call(self, method: str, path: str, ok: tuple[int, ...], **kw) -> dict:
        r = self.http.request(method, self.base + path, timeout=60, **kw)
        if r.status_code not in ok:
            raise DemoError(f"{method} {path}: {r.status_code} {r.text[:500]}")
        return r.json() if r.content else {}

    def observations_by_device(self, devices: set[str]) -> dict[str, str]:
        """Observation id of each device in <devices> that already has one (one packet per demo device)."""
        found, cursor = {}, None
        while True:
            params = {"simulated": "true", "limit": 200} | ({"cursor": cursor} if cursor else {})
            page = self.call("GET", "/observations", (200,), params=params)
            for o in page["items"]:
                if o["deviceExternalId"] in devices:
                    found.setdefault(o["deviceExternalId"], o["id"])
            cursor = page.get("nextCursor")
            if not cursor or len(found) == len(devices):
                return found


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


def _create_zone_and_incident(api: Api, manifest: dict, change: ChangeResult | None, label: str) -> tuple[DemoIds, dict]:
    if change is None:
        raise DemoError(f"{label}: no change of at least {config.MIN_AREA_M2} m2 between the two scenes; "
                        "nothing was created.")
    ids = demo_ids(manifest)
    zone = zone_body(manifest, change, ids)
    api.call("POST", "/zones", (200, 201), json=zone)
    log.info("%s: zone %s (%d changed pixels, %.0f m2)", label, ids.zone, change.pixels, change.area_m2)
    _checkpoint("zone")
    api.call("POST", "/events", (200, 201), json=event_body(zone, ids))
    log.info("%s: incident %s (%s)", label, ids.event, incident_title(ids.zone))
    _checkpoint("event")
    return ids, zone


def run_case(case_dir: Path, api_url: str, web_url: str = "http://localhost:3000") -> dict:
    """A Crimea case: zone, incident, the case's synthetic packets through the collector, links."""
    manifest, change = load(case_dir)
    case = scenarios.BY_ID[manifest["case"]]
    api = Api(api_url)
    ids, zone = _create_zone_and_incident(api, manifest, change, case.id)

    centre = shape(change.geometry).representative_point()
    packets = sound.packets(case, zone["observedAt"], point=(centre.x, centre.y))
    devices = {p.device for p in packets}
    known = api.observations_by_device(devices)
    for p in packets:
        if p.device not in known:
            replay(p.message, p.device, api_url)
    known = api.observations_by_device(devices)
    missing = sorted(devices - known.keys())
    if missing:
        raise DemoError(f"{case.id}: the collector delivered nothing for {', '.join(missing)}")
    _checkpoint("sound")

    observations = [known[p.device] for p in packets]
    for observation in observations:
        api.call("PUT", f"/events/{ids.event}/observations/{observation}", (200,))
    log.info("%s: %d observation(s) linked", case.id, len(observations))
    return {"case": case.id, "kind": case.kind, "place": case.place, "zoneId": str(ids.zone), "eventId": str(ids.event),
            "incident": incident_title(ids.zone), "observationIds": observations,
            "sceneIds": zone["provenance"]["sceneIds"], "sceneDates": zone["provenance"]["dates"],
            "synthetic": manifest["synthetic"], "changedPixels": change.pixels,
            "incidentUrl": f"{web_url.rstrip('/')}/incidents/{ids.event}"}


def case_dirs(root: Path) -> list[Path]:
    dirs = sorted(d for d in Path(root).glob("crimea-*") if (d / "manifest.json").exists())
    if not dirs:
        raise DemoError(f"no crimea-NN/manifest.json under {root}; run `fetch` first.")
    return dirs


def run_crimea(root: Path, api_url: str, web_url: str = "http://localhost:3000") -> dict:
    cases = [run_case(d, api_url, web_url) for d in case_dirs(root)]
    return {"scenario": scenarios.SCENARIO, "zones": len(cases), "incidents": len(cases),
            "observations": sum(len(c["observationIds"]) for c in cases), "cases": cases}


DEMO_SCENARIOS = [scenarios.SCENARIO, *config.LEGACY_SCENARIOS]

RESET_SQL = """
WITH z AS (SELECT id FROM zones WHERE provenance->>'scenario' = ANY(%(scenarios)s)),
     e AS (SELECT id FROM ingest.field_events WHERE zone_id IN (SELECT id FROM z)),
     unlinked AS (UPDATE ingest.observations SET field_event_id = NULL
                  WHERE field_event_id IN (SELECT id FROM e) RETURNING id),
     events AS (DELETE FROM ingest.field_events WHERE id IN (SELECT id FROM e) RETURNING id)
SELECT (SELECT count(*) FROM z), (SELECT count(*) FROM events), (SELECT count(*) FROM unlinked)
"""


def reset(database_url: str) -> dict:
    """Remove the zones and incidents of the demo scenarios (found by provenance); demo observations stay, unlinked."""
    import psycopg

    with psycopg.connect(database_url) as conn:
        zones, events, unlinked = conn.execute(RESET_SQL, {"scenarios": DEMO_SCENARIOS}).fetchone()
        conn.execute("DELETE FROM zones WHERE provenance->>'scenario' = ANY(%(scenarios)s)", {"scenarios": DEMO_SCENARIOS})
    return {"zonesDeleted": zones, "eventsDeleted": events, "observationsUnlinked": unlinked}
