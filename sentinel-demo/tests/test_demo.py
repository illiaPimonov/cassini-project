"""Demo steps: deterministic ids, request bodies and the synthetic sound packet."""
import json
import re
from pathlib import Path

import pytest

from sentinel_demo import config, demo
from sentinel_demo.change import ChangeResult

FIXTURE = json.loads((Path(__file__).resolve().parents[2] / "contracts" / "fixtures" / "mock_v2.json").read_text())


def manifest(source="earth-search", synthetic=False, before="S2A_BEFORE", after="S2B_AFTER"):
    return {
        "scenario": config.SCENARIO, "source": source, "synthetic": synthetic, "bbox": list(config.AOI_BBOX),
        "crs": "EPSG:32633", "resolution": 20, "attribution": "Contains modified Copernicus Sentinel data 2025",
        "scenes": [{"role": "before", "id": before, "datetime": "2025-03-22T10:06:47.602000Z"},
                   {"role": "after", "id": after, "datetime": "2025-04-27T10:16:33.123000Z"}],
    }


CHANGE = ChangeResult(
    geometry={"type": "Polygon", "coordinates": [[[15.7, 50.72], [15.72, 50.72], [15.72, 50.74], [15.7, 50.72]]]},
    pixels=150, area_m2=60_000.0)


def test_ids_are_deterministic_for_the_same_input():
    assert demo.demo_ids(manifest()) == demo.demo_ids(manifest())


@pytest.mark.parametrize("change", [
    {"source": "synthetic"}, {"before": "S2A_OTHER"}, {"after": "S2B_OTHER"},
])
def test_another_source_or_scene_gives_another_zone_event_and_device(change):
    a, b = demo.demo_ids(manifest()), demo.demo_ids(manifest(**change))

    assert (a.zone, a.event, a.device) != (b.zone, b.event, b.device)
    assert a.zone != b.zone and a.event != b.event and a.device != b.device


def test_algorithm_version_is_part_of_the_id(monkeypatch):
    before = demo.demo_ids(manifest())
    monkeypatch.setattr(config, "ALGORITHM_VERSION", config.ALGORITHM_VERSION + 1)

    assert demo.demo_ids(manifest()).zone != before.zone


def test_zone_body_carries_geometry_and_provenance():
    ids = demo.demo_ids(manifest())

    body = demo.zone_body(manifest(), CHANGE, ids)

    assert body["id"] == str(ids.zone) and body["kind"] == "snow"
    assert body["geometry"] == CHANGE.geometry
    assert body["observedAt"] == "2025-04-27T10:16:33.123000Z"
    p = body["provenance"]
    assert p["scenario"] == config.SCENARIO and p["source"] == "earth-search" and p["synthetic"] is False
    assert p["sceneIds"] == ["S2A_BEFORE", "S2B_AFTER"]
    assert p["crs"] == "EPSG:32633" and p["algorithmVersion"] == config.ALGORITHM_VERSION
    assert p["attribution"] == "Contains modified Copernicus Sentinel data 2025"
    assert body["hypothesis"] == "Snow cover change detected on Copernicus Sentinel-2 imagery"
    json.dumps(body, allow_nan=False)


def test_synthetic_input_is_labelled_as_simulated():
    body = demo.zone_body(manifest(source="synthetic", synthetic=True), CHANGE, demo.demo_ids(manifest()))

    assert body["hypothesis"] == "Simulated change on Copernicus Sentinel-2 imagery"
    assert body["provenance"]["synthetic"] is True


def test_incident_number_is_the_first_8_hex_of_sha256_of_the_zone_id():
    import hashlib
    zone = demo.demo_ids(manifest()).zone

    assert demo.incident_title(zone) == "Incident " + hashlib.sha256(str(zone).encode()).hexdigest()[:8]
    assert demo.incident_title(zone) == demo.incident_title(zone)
    assert demo.incident_title(demo.demo_ids(manifest(after="S2B_OTHER")).zone) != demo.incident_title(zone)


def test_event_body_is_the_incident_of_the_zone_with_the_training_note():
    ids = demo.demo_ids(manifest())
    body = demo.event_body(demo.zone_body(manifest(), CHANGE, ids), ids)

    assert body == {"id": str(ids.event), "title": demo.incident_title(ids.zone), "zoneId": str(ids.zone),
                    "occurredAt": "2025-04-27T10:16:33.123000Z",
                    "note": "Training scenario. Snow cover change detected on Copernicus Sentinel-2 imagery; "
                            "acoustic sensors dispatched to the zone."}
    assert re.fullmatch(r"Incident [0-9a-f]{8}", body["title"])


def test_sound_packet_is_mock_v2_moved_by_whole_hours_into_the_zone():
    message = demo.platform_message(FIXTURE, "2025-04-27T10:16:33.123000Z", lon=15.71, lat=50.73)

    # fixture platformAt 2026-11-28T10:05:00Z -> same minute of the hour on the scene date
    assert message["at"] == "2025-04-27T10:05:00.000Z"
    assert message["value"]["messageDateUtc"] == "2025-04-27T10:04:58.000Z"
    assert message["value"]["dopplerPosition"]["dateUtc"] == "2025-04-27T10:04:58.000Z"
    assert (message["value"]["dopplerPosition"]["longitude"], message["value"]["dopplerPosition"]["latitude"]) == (15.71, 50.73)
    assert message["value"]["payload"] == FIXTURE["rawPayload"]["payload"]
    assert FIXTURE["rawPayload"]["messageDateUtc"] == "2026-11-28T10:04:58.000Z"  # fixture itself untouched


def test_run_without_change_creates_nothing(tmp_path, monkeypatch):
    monkeypatch.setattr(demo, "load", lambda _: (manifest(), None))
    monkeypatch.setattr(demo.Api, "call", lambda *a, **k: pytest.fail("no API call expected"))

    with pytest.raises(demo.DemoError, match="nothing was created"):
        demo.run(tmp_path, "http://api.invalid", Path("unused"))


def test_missing_manifest_is_a_clear_error(tmp_path):
    with pytest.raises(demo.DemoError, match="fetch"):
        demo.load(tmp_path)
