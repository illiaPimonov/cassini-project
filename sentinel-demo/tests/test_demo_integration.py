"""The whole Crimea demo against a real Cassini.Api and the real collector.

Needs SENTINEL_API_URL_E2E (API base URL), SENTINEL_DATABASE_URL_E2E (same database, for reset) and
SENTINEL_COLLECTOR / SENTINEL_COLLECTOR_CWD (collector command, e.g. "../collector/.venv/bin/python -m
cassini_collector" run in ../collector). Every run must end with exactly 10 zones, 10 incidents and the expected
number of observations.
"""
import os
from pathlib import Path

import pytest
import requests

from sentinel_demo import demo, scenarios

API = os.environ.get("SENTINEL_API_URL_E2E")
DB = os.environ.get("SENTINEL_DATABASE_URL_E2E")
pytestmark = pytest.mark.skipif(not (API and DB and os.environ.get("SENTINEL_COLLECTOR")),
                                reason="set SENTINEL_API_URL_E2E, SENTINEL_DATABASE_URL_E2E and SENTINEL_COLLECTOR")
DATA = Path(__file__).resolve().parents[2] / "demo" / "sentinel2"
EXPECTED_OBSERVATIONS = sum(c.observations for c in scenarios.CRIMEA)


@pytest.fixture(autouse=True)
def clean():
    demo.reset(DB)
    yield
    demo.reset(DB)


def get(path, **params):
    r = requests.get(API + path, params=params, timeout=30)
    r.raise_for_status()
    return r.json()


def counts() -> tuple[int, int, int]:
    zones = [f for f in get("/zones", bbox="-180,-90,180,90")["features"]
             if (f["properties"].get("provenance") or {}).get("scenario") == scenarios.SCENARIO]
    zone_ids = {f["id"] for f in zones}
    incidents = [e for e in get("/events") if e["zoneId"] in zone_ids]
    observations = sum(len(get(f"/events/{e['id']}")["observations"]) for e in incidents)
    return len(zones), len(incidents), observations


def run():
    return demo.run_crimea(DATA, API)


def test_two_runs_give_ten_zones_ten_incidents_and_the_expected_observations():
    first = run()
    second = run()

    assert first == second
    assert (first["zones"], first["incidents"], first["observations"]) == (10, 10, EXPECTED_OBSERVATIONS)
    assert counts() == (10, 10, EXPECTED_OBSERVATIONS)
    for case in first["cases"]:
        card = get(f"/events/{case['eventId']}")
        assert card["title"] == demo.incident_title(demo.demo_ids(demo.load(DATA / case["case"])[0]).zone)
        assert card["zone"]["id"] == case["zoneId"] and card["zone"]["kind"] == case["kind"]
        assert sorted(o["id"] for o in card["observations"]) == sorted(case["observationIds"])
        assert all(o["simulated"] and o["sourceSystem"] == "cassini-mock" for o in card["observations"])
        zone = get(f"/zones/{case['zoneId']}")["properties"]
        assert zone["provenance"]["synthetic"] is True and zone["provenance"]["previews"]["after"].endswith("after.png")
    analysis = get(f"/observations/{first['cases'][0]['observationIds'][0]}")["analysis"]
    assert analysis is not None and analysis["status"] == "ok"
    types = {get(f"/observations/{o}")["acoustic"]["impulseTypeName"] for c in first["cases"] for o in c["observationIds"]}
    assert types == {"none", "single", "dual", "periodic"}


@pytest.mark.parametrize("step", ["zone", "event", "sound"])
def test_rerun_after_an_interrupted_run_converges(monkeypatch, step):
    monkeypatch.setenv("SENTINEL_DEMO_STOP_AFTER", step)
    with pytest.raises(demo.Interrupted):
        run()
    monkeypatch.delenv("SENTINEL_DEMO_STOP_AFTER")

    run()
    run()

    assert counts() == (10, 10, EXPECTED_OBSERVATIONS)


def test_reset_removes_only_the_demo_and_a_new_run_relinks_the_same_observations():
    other = requests.post(API + "/zones", timeout=30, json={
        "bbox": [34.10, 44.50, 34.11, 44.51], "kind": "snow", "observedAt": "2025-09-22T10:00:00Z",
        "hypothesis": "not part of the demo"})
    assert other.status_code == 201
    first = run()

    assert demo.reset(DB) == {"zonesDeleted": 10, "eventsDeleted": 10, "observationsUnlinked": EXPECTED_OBSERVATIONS}
    case = first["cases"][0]
    assert requests.get(f"{API}/zones/{case['zoneId']}", timeout=30).status_code == 404
    assert requests.get(f"{API}/events/{case['eventId']}", timeout=30).status_code == 404
    assert requests.get(f"{API}/zones/{other.json()['id']}", timeout=30).status_code == 200
    assert get(f"/observations/{case['observationIds'][0]}")["eventId"] is None

    again = run()
    assert [c["observationIds"] for c in again["cases"]] == [c["observationIds"] for c in first["cases"]]
    assert counts() == (10, 10, EXPECTED_OBSERVATIONS)
