"""API unavailable, collector restarted, API back: every message arrives exactly once.

Runs against the in-process fake API by default. Set CASSINI_API_URL_E2E to the URL of a real Cassini.Api
(e.g. http://localhost:5080) to run the same scenario end to end against PostgreSQL.
"""
import json
import os
import subprocess
import sys
import urllib.request
import uuid

import pytest

from conftest import COLLECTOR, FakeIngestApi, free_port


def collector(args, queue, api_url, device="mock-device-001"):
    env = {k: v for k, v in os.environ.items() if not k.startswith("ATT_")}
    env.update(CASSINI_API_URL=api_url, COLLECTOR_QUEUE=str(queue), ATT_DEVICE_ID=device,
               COLLECTOR_BASE_DELAY_S="0.05", COLLECTOR_MAX_DELAY_S="0.5")
    return subprocess.run([sys.executable, "-m", "cassini_collector", *args], cwd=COLLECTOR, env=env,
                          capture_output=True, text=True, timeout=120)


MOCK_ARGS = ["mock", "--count", "3", "--seed", "11", "--start", "2026-11-28T06:00:00Z"]


def test_restart_while_api_is_down_delivers_each_message_once(tmp_path):
    queue = tmp_path / "outbox.sqlite3"
    port = free_port()
    url = f"http://127.0.0.1:{port}"

    down = collector([*MOCK_ARGS, "--max-wait", "0.3"], queue, url)  # API down: process gives up and exits
    assert down.returncode == 2, down.stderr
    assert '"pending": 3' in down.stdout

    with FakeIngestApi(port) as api:
        api.fail_next = [503]  # the API is still starting up
        restarted = collector(["flush", "--max-wait", "20"], queue, url)  # new process, same queue file
        assert restarted.returncode == 0, restarted.stderr
        assert len(api.stored) == 3

        again = collector([*MOCK_ARGS, "--max-wait", "20"], queue, url)  # repeated import: same keys
        assert again.returncode == 0, again.stderr
        assert len(api.stored) == 3
        assert '"pending": 0' in again.stdout


E2E_URL = os.getenv("CASSINI_API_URL_E2E")


@pytest.mark.skipif(not E2E_URL, reason="set CASSINI_API_URL_E2E to run against a real Cassini.Api")
def test_restart_against_the_real_api_stores_each_message_once(tmp_path):
    queue = tmp_path / "outbox.sqlite3"
    device = f"e2e-{uuid.uuid4().hex[:8]}"

    down = collector([*MOCK_ARGS, "--max-wait", "0.3"], queue, f"http://127.0.0.1:{free_port()}", device)
    assert down.returncode == 2, down.stderr

    assert collector(["flush", "--max-wait", "30"], queue, E2E_URL, device).returncode == 0
    assert collector([*MOCK_ARGS, "--max-wait", "30"], queue, E2E_URL, device).returncode == 0

    with urllib.request.urlopen(f"{E2E_URL}/observations?simulated=true&limit=200") as r:
        items = json.load(r)["items"]
    mine = [i for i in items if i["deviceExternalId"] == device]
    assert len(mine) == 3
    assert len({i["rawMessageId"] for i in mine}) == 3
    from cassini_collector import analysis
    if analysis.features_file() is not None:  # one current analysis result per observation
        for i in mine:
            with urllib.request.urlopen(f"{E2E_URL}/observations/{i['id']}") as r:
                a = json.load(r)["analysis"]
            assert (a["analyzerVersion"], a["status"]) == (analysis.ANALYZER_VERSION, "ok")
