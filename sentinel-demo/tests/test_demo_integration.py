"""The whole demo against a real Cassini.Api and the real collector.

Needs SENTINEL_API_URL_E2E (API base URL), SENTINEL_DATABASE_URL_E2E (same database, for reset) and
SENTINEL_COLLECTOR / SENTINEL_COLLECTOR_CWD (collector command, e.g. "../collector/.venv/bin/python -m
cassini_collector" run in ../collector). Every scenario must end with exactly 1 zone, 1 event, 1 observation.
"""
import os

import pytest
import requests

from sentinel_demo import config, demo, fetch

API = os.environ.get("SENTINEL_API_URL_E2E")
DB = os.environ.get("SENTINEL_DATABASE_URL_E2E")
pytestmark = pytest.mark.skipif(not (API and DB and os.environ.get("SENTINEL_COLLECTOR")),
                                reason="set SENTINEL_API_URL_E2E, SENTINEL_DATABASE_URL_E2E and SENTINEL_COLLECTOR")
FIXTURE = demo.Path(__file__).resolve().parents[2] / "contracts" / "fixtures" / "mock_v2.json"


@pytest.fixture
def data_dir(tmp_path):
    fetch.fetch_synthetic(tmp_path)
    demo.reset(DB)
    yield tmp_path
    demo.reset(DB)


def get(path, **params):
    r = requests.get(API + path, params=params, timeout=30)
    r.raise_for_status()
    return r.json()


def counts(ids: demo.DemoIds) -> tuple[int, int, int]:
    bbox = ",".join(map(str, config.AOI_BBOX))
    zones = [f for f in get("/zones", bbox=bbox)["features"]
             if (f["properties"].get("provenance") or {}).get("scenario") == config.SCENARIO]
    events = [e for e in get("/events") if e["zoneId"] in {f["id"] for f in zones}]
    observations = get("/observations", eventId=str(ids.event))["items"]
    return len(zones), len(events), len(observations)


def run(data_dir):
    return demo.run(data_dir, API, FIXTURE)


def test_two_runs_give_one_zone_one_event_one_observation(data_dir):
    first = run(data_dir)
    second = run(data_dir)

    assert first == second
    ids = demo.demo_ids(demo.load(data_dir)[0])
    assert counts(ids) == (1, 1, 1)
    card = get(f"/events/{ids.event}")
    assert card["title"] == "Произошло происшествие X"
    assert card["note"] == "Учебный сценарий. Изменение снежного покрова на демонстрационном участке"
    assert card["zone"]["id"] == str(ids.zone)
    assert [o["id"] for o in card["observations"]] == [first["observationId"]]
    assert card["observations"][0]["simulated"] is True
    analysis = get(f"/observations/{first['observationId']}")["analysis"]
    assert analysis is not None and analysis["status"] == "ok"


@pytest.mark.parametrize("step", ["zone", "event", "sound"])
def test_rerun_after_an_interrupted_run_converges(data_dir, monkeypatch, step):
    monkeypatch.setenv("SENTINEL_DEMO_STOP_AFTER", step)
    with pytest.raises(demo.Interrupted):
        run(data_dir)
    monkeypatch.delenv("SENTINEL_DEMO_STOP_AFTER")

    run(data_dir)
    run(data_dir)

    assert counts(demo.demo_ids(demo.load(data_dir)[0])) == (1, 1, 1)


def test_reset_removes_only_this_scenario_and_a_new_run_relinks_the_same_observation(data_dir):
    other = requests.post(API + "/zones", timeout=30, json={
        "bbox": [15.70, 50.72, 15.71, 50.73], "kind": "snow", "observedAt": "2025-04-27T10:00:00Z",
        "hypothesis": "not part of the demo"})
    assert other.status_code == 201
    first = run(data_dir)

    assert demo.reset(DB) == {"zonesDeleted": 1, "eventsDeleted": 1, "observationsUnlinked": 1}
    assert requests.get(f"{API}/zones/{first['zoneId']}", timeout=30).status_code == 404
    assert requests.get(f"{API}/events/{first['eventId']}", timeout=30).status_code == 404
    assert requests.get(f"{API}/zones/{other.json()['id']}", timeout=30).status_code == 200
    assert get(f"/observations/{first['observationId']}")["eventId"] is None

    again = run(data_dir)
    assert again["observationId"] == first["observationId"]
    assert counts(demo.demo_ids(demo.load(data_dir)[0])) == (1, 1, 1)
