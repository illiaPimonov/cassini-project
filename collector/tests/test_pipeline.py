"""The HTTP adapter runs after the existing upstream decoding; mock mode needs no ATT_TOKEN."""
import json
import os
import subprocess
import sys

from cassini_collector import mock
from cassini_collector.delivery import Delivery
from cassini_collector.outbox import Outbox
from cassini_collector.pipeline import Pipeline
from conftest import COLLECTOR

MSG = {"at": "2026-11-28T10:05:00.000Z",
       "value": {"payload": "0c35000507b20fa3ffc0c8a52064b441be86e01d", "messageDateUtc": "2026-11-28T10:04:58.000Z"}}


def pipeline(tmp_path, url="http://127.0.0.1:9", **kw):
    box = Outbox(tmp_path / "q.sqlite3")
    p = Pipeline(box, Delivery(box, url), source_system="allthingstalk:test", device_id="dev-1",
                 interval_s=60, payload_format="v2", **kw)
    return p, box


def test_mqtt_and_http_history_give_one_queued_message_with_one_key(tmp_path):
    p, box = pipeline(tmp_path)

    p.handle("payload", MSG, "mqtt")
    p.handle("payload", {"at": "2026-11-28T10:05:00", "data": MSG["value"]}, "http")

    (item,) = box.due()
    assert item.key == '["allthingstalk:test",false,"dev-1","payload","2026-11-28T10:05:00.000Z"]'
    assert item.body["decoded"]["acoustic"]["impulseTypeName"] == "dual"


def test_real_messages_use_the_configured_payload_format_and_mock_is_always_v2(tmp_path):
    p, box = pipeline(tmp_path, kineis_device_id="k-1")
    p.payload_format = "demo_sketch"

    p.handle("payload", MSG, "mqtt")
    p.handle("mock", MSG, "mock", simulated=True)

    by_sim = {i.body["simulated"]: i.body for i in box.due()}
    assert by_sim[False]["payloadFormat"] == "demo_sketch" and "decoded" not in by_sim[False]
    assert by_sim[True]["payloadFormat"] == "v2" and by_sim[True]["decoded"]["kineis"]["deviceId"] is None


def test_mock_messages_are_deterministic_and_synthetic():
    a = list(mock.messages(count=3, start="2026-11-28T00:00:00Z", step_s=300, seed=7, interval_s=60))
    b = list(mock.messages(count=3, start="2026-11-28T00:00:00Z", step_s=300, seed=7, interval_s=60))

    assert a == b
    assert [m["at"] for _, m in a] == ["2026-11-28T00:00:00.000Z", "2026-11-28T00:05:00.000Z", "2026-11-28T00:10:00.000Z"]
    assert all(asset == "mock" for asset, _ in a)
    lat = a[0][1]["value"]["dopplerPosition"]["latitude"]
    assert 44 < lat < 53  # Ukraine, near the civil demo zones


def test_mock_mode_runs_without_att_token(tmp_path, fake_api):
    env = {k: v for k, v in os.environ.items() if not k.startswith("ATT_")}
    env.update(CASSINI_API_URL=fake_api.url, COLLECTOR_QUEUE=str(tmp_path / "q.sqlite3"))

    run = subprocess.run([sys.executable, "-m", "cassini_collector", "mock", "--count", "2", "--max-wait", "5"],
                         cwd=COLLECTOR, env=env, capture_output=True, text=True, timeout=60)

    assert run.returncode == 0, run.stderr
    assert len(fake_api.stored) == 2
    assert all(m["simulated"] and m["sourceSystem"] == "cassini-mock" for m in fake_api.stored.values())


def test_live_mode_still_requires_a_token(tmp_path):
    env = {k: v for k, v in os.environ.items() if not k.startswith("ATT_")}
    # cwd without a .env file, so no token can come from there
    env.update(ATT_DEVICE_ID="dev-1", COLLECTOR_QUEUE=str(tmp_path / "q.sqlite3"), PYTHONPATH=str(COLLECTOR))

    run = subprocess.run([sys.executable, "-m", "cassini_collector", "run"], cwd=tmp_path, env=env,
                         capture_output=True, text=True, timeout=60)

    assert run.returncode != 0 and "ATT_TOKEN" in run.stderr + run.stdout


def test_replay_sends_synthetic_platform_messages_from_stdin_through_the_pipeline(tmp_path, fake_api):
    """replay: one platform message {"at", "value"} per line -> the same contract message as the shared fixture."""
    from cassini_collector import analysis
    from conftest import CONTRACTS
    fixture = json.loads((CONTRACTS / "fixtures" / "mock_v2.json").read_text())
    line = json.dumps({"at": fixture["platformAt"], "value": fixture["rawPayload"]})
    env = {k: v for k, v in os.environ.items() if not k.startswith("ATT_")}
    env.update(CASSINI_API_URL=fake_api.url, COLLECTOR_QUEUE=str(tmp_path / "q.sqlite3"))

    run = subprocess.run([sys.executable, "-m", "cassini_collector", "replay", "--device", "fixture-device-001",
                          "--asset", "payload", "--max-wait", "10"], cwd=COLLECTOR, env=env, input=line + "\n",
                         capture_output=True, text=True, timeout=60)

    assert run.returncode == 0, run.stderr
    assert '"pending": 0' in run.stdout
    (sent,) = fake_api.stored.values()
    if analysis.features_file() is None:
        fixture.pop("acousticAnalysis")
    assert sent == fixture
