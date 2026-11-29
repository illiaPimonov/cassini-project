"""Demo steps: deterministic ids, incident title, request bodies, cases on disk and the run without a change."""
import hashlib
import json
import re
from pathlib import Path

import pytest

from sentinel_demo import config, demo, scenarios
from sentinel_demo.change import ChangeResult

DATA = Path(__file__).resolve().parents[2] / "demo" / "sentinel2"


def manifest(case="crimea-01", kind="snow", synthetic=True, scene="S2C_T36TWQ_20250922T083737_L2A", source="earth-search"):
    return {
        "scenario": scenarios.SCENARIO, "case": case, "kind": kind, "place": "Ai-Petri plateau", "source": source,
        "synthetic": synthetic, "bbox": [34.0, 44.45, 34.04, 44.48], "crs": "EPSG:32636", "resolution": 20,
        "attribution": "Contains modified Copernicus Sentinel data 2025",
        "scenes": [{"role": "before", "id": scene, "datetime": "2025-09-22T08:48:04.355000Z"},
                   {"role": "after", "id": scene + "_SIMULATED", "datetime": "2025-09-22T08:48:04.355000Z",
                    "synthetic": True, "sourceSceneId": scene}],
    }


CHANGE = ChangeResult(
    geometry={"type": "Polygon", "coordinates": [[[34.01, 44.46], [34.02, 44.46], [34.02, 44.47], [34.01, 44.46]]]},
    pixels=150, area_m2=60_000.0)


def test_ids_are_deterministic_for_the_same_input():
    assert demo.demo_ids(manifest()) == demo.demo_ids(manifest())


@pytest.mark.parametrize("change", [{"source": "other"}, {"scene": "S2A_OTHER"}, {"case": "crimea-02"}])
def test_another_source_scene_or_case_gives_another_zone_and_incident(change):
    a, b = demo.demo_ids(manifest()), demo.demo_ids(manifest(**change))

    assert a.zone != b.zone and a.event != b.event


def test_algorithm_version_is_part_of_the_id(monkeypatch):
    before = demo.demo_ids(manifest())
    monkeypatch.setattr(config, "ALGORITHM_VERSION", config.ALGORITHM_VERSION + 1)

    assert demo.demo_ids(manifest()).zone != before.zone


def test_incident_number_is_the_first_8_hex_of_sha256_of_the_zone_id():
    zone = demo.demo_ids(manifest()).zone

    assert demo.incident_title(zone) == "Incident " + hashlib.sha256(str(zone).encode()).hexdigest()[:8]
    assert demo.incident_title(demo.demo_ids(manifest(case="crimea-02")).zone) != demo.incident_title(zone)


def test_event_body_is_the_incident_of_the_zone_with_the_training_note():
    ids = demo.demo_ids(manifest())
    body = demo.event_body(demo.zone_body(manifest(), CHANGE, ids), ids)

    assert body == {"id": str(ids.event), "title": demo.incident_title(ids.zone), "zoneId": str(ids.zone),
                    "occurredAt": "2025-09-22T08:48:04.355000Z",
                    "note": "Training scenario. Snow cover change detected on Copernicus Sentinel-2 imagery; "
                            "acoustic sensors dispatched to the zone."}
    assert re.fullmatch(r"Incident [0-9a-f]{8}", body["title"])


def test_a_real_change_has_the_real_hypothesis():
    body = demo.zone_body(manifest(synthetic=False), CHANGE, demo.demo_ids(manifest()))

    assert body["hypothesis"] == "Snow cover change detected on Copernicus Sentinel-2 imagery"
    assert body["provenance"]["synthetic"] is False


def test_run_without_change_creates_nothing(tmp_path, monkeypatch):
    monkeypatch.setattr(demo, "load", lambda _: (manifest(), None))
    monkeypatch.setattr(demo.Api, "call", lambda *a, **k: pytest.fail("no API call expected"))

    with pytest.raises(demo.DemoError, match="nothing was created"):
        demo.run_case(tmp_path, "http://api.invalid")


def test_missing_manifest_is_a_clear_error(tmp_path):
    with pytest.raises(demo.DemoError, match="fetch"):
        demo.load(tmp_path)
    with pytest.raises(demo.DemoError, match="fetch"):
        demo.case_dirs(tmp_path)


# ---------- the committed frames (demo/sentinel2/crimea-NN) ----------

@pytest.mark.parametrize("case", scenarios.CRIMEA, ids=lambda c: c.id)
def test_each_committed_case_gives_one_contour_in_its_window_on_a_real_frame(case):
    from shapely.geometry import box, shape

    m, change = demo.load(DATA / case.id)

    assert (m["case"], m["kind"], m["synthetic"]) == (case.id, case.kind, True)
    before, after = m["scenes"]
    assert re.fullmatch(r"S2[ABC]_T3[67]\w{3}_2025\d{4}T\d{6}_L2A", before["id"])
    assert after["sourceSceneId"] == before["id"] and after["id"] == before["id"] + "_SIMULATED"
    assert m["crs"] in ("EPSG:32636", "EPSG:32637")
    assert change is not None and change.pixels == m["patch"]["changedPixels"]
    assert box(*m["bbox"]).contains(shape(change.geometry))
    for role in ("before", "after"):
        assert (DATA.parents[1] / "web" / "public" / m["previews"][role].lstrip("/")).is_file()
    json.dumps(demo.zone_body(m, change, demo.demo_ids(m)), allow_nan=False)
