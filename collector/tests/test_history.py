"""Repeatable import of the existing cassini-client PostgreSQL history through the ingest contract.

The source schema is created and filled by the unchanged upstream db.DB and Collector in a throw-away schema
test_<random>; PostgreSQL comes from the PG* variables (skipped if unreachable), like the upstream DB tests.
"""
import os
import time
import uuid

import pytest

from cassini_collector import history, upstream
from cassini_collector.delivery import Delivery
from cassini_collector.outbox import Outbox

psycopg = pytest.importorskip("psycopg")
from psycopg import sql  # noqa: E402

SINGLE = upstream.decoder.encode_payload({"sensor_type": 0, "impulse_type": 1, "start_time_ms": 200_000,
                                          "slow_peak_level": 200, "imp_peak_offset": 10, "imp_peak_level": 150})


@pytest.fixture
def source_schema(monkeypatch):
    monkeypatch.setenv("ATT_DEVICE_ID", "hist-device")
    schema = f"test_{uuid.uuid4().hex[:10]}"
    try:
        db = upstream.client_db.DB(schema=schema, read_role="")
    except psycopg.OperationalError as e:
        pytest.skip(f"PostgreSQL not reachable: {e}")
    cfg = upstream.att_client.Config(need_token=False)
    col = upstream.att_client.Collector(cfg, db, kineis_device_id="k-1")
    # real protocol v2 via MQTT and HTTP history (different envelopes), one Boolean asset value, mock data
    col.handle("payload", {"at": "2026-11-28T10:05:00Z", "value": SINGLE.hex()}, "mqtt")
    col.handle("payload", {"at": "2026-11-28T10:10:00Z", "data": SINGLE.hex()}, "http")
    col.handle("data", {"at": "2026-11-28T10:11:00Z", "value": True}, "mqtt")
    col.handle("mock", {"at": "2026-11-28T09:00:00Z", "value": {"payload": SINGLE.hex()}}, "mock", simulated=True)
    col.handle("mock", {"at": "2026-11-28T09:05:00Z", "value": {"payload": SINGLE.hex()}}, "mock", simulated=True)
    # real demo_sketch messages
    cfg.payload_format = "demo_sketch"
    col.handle("payload", {"at": "2026-11-28T11:41:57.209Z", "value": "F4082100F20310281F0000000000000000000000"}, "mqtt")
    db.close()
    yield schema
    with psycopg.connect(autocommit=True) as c:
        c.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))


def fingerprint(schema: str) -> str:
    """Content hash of every upstream table: proves the import did not change the source DB."""
    with psycopg.connect(autocommit=True) as c:
        parts = []
        for t in ("raw_messages", "observations", "acoustic", "impulses"):
            parts.append(c.execute(sql.SQL("SELECT count(*) || ':' || coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') "
                                           "FROM {}.{} x").format(sql.Identifier(schema), sql.Identifier(t))).fetchone()[0])
        return ";".join(parts)


def run_import(schema, url, tmp_path):
    box = Outbox(tmp_path / "history.sqlite3")
    try:
        return history.import_history(box, Delivery(box, url, base_delay_s=0.05, max_delay_s=0.2),
                                      schema=schema, api_host="verhaert.allthingstalk.io", interval_s=60, max_wait_s=20)
    finally:
        box.close()


def test_import_report_compares_source_and_accepted_by_format_and_simulated(source_schema, fake_api, tmp_path):
    report = run_import(source_schema, fake_api.url, tmp_path)

    assert report.rows == {
        ("demo_sketch", False): history.Counts(source=1, created=1, duplicate=0, rejected=0, pending=0),
        ("v2", False): history.Counts(source=3, created=3, duplicate=0, rejected=0, pending=0),
        ("v2", True): history.Counts(source=2, created=2, duplicate=0, rejected=0, pending=0),
    }
    assert report.complete
    sent = list(fake_api.stored.values())
    assert {m["sourceSystem"] for m in sent if m["simulated"]} == {"cassini-mock"}
    assert {m["sourceSystem"] for m in sent if not m["simulated"]} == {"allthingstalk:verhaert.allthingstalk.io"}
    by_asset = {(m["asset"], m["platformAt"]): m for m in sent}
    assert by_asset[("payload", "2026-11-28T10:10:00.000Z")]["rawPayload"] == SINGLE.hex()  # HTTP "data" envelope
    assert "decodeError" in by_asset[("data", "2026-11-28T10:11:00.000Z")]  # Boolean asset: original kept
    assert by_asset[("payload", "2026-11-28T10:05:00.000Z")]["decoded"]["kineis"]["deviceId"] is None
    text = report.table()
    assert "demo_sketch" in text and "source" in text and "accepted" in text


def test_repeated_import_duplicates_nothing_and_leaves_the_source_unchanged(source_schema, fake_api, tmp_path):
    before = fingerprint(source_schema)

    run_import(source_schema, fake_api.url, tmp_path)
    second = run_import(source_schema, fake_api.url, tmp_path)

    assert len(fake_api.stored) == 6
    assert all(c.created == 0 and c.duplicate == c.source for c in second.rows.values())
    assert second.complete
    assert fingerprint(source_schema) == before


def test_history_import_goes_through_the_same_analysis(source_schema, fake_api, tmp_path, external_features):
    run_import(source_schema, fake_api.url, tmp_path)

    sent = list(fake_api.stored.values())
    analysed = [m for m in sent if "acousticAnalysis" in m]
    assert analysed and all(m["acousticAnalysis"]["status"] == "ok" for m in analysed)
    assert all("decoded" in m and m["decoded"]["sensorType"] == 0 for m in analysed)
    assert not any("acousticAnalysis" in m for m in sent if "decoded" not in m)  # demo_sketch, decode errors


def test_reimport_after_an_analyzer_update_reports_updated_results_not_duplicates(
        source_schema, fake_api, tmp_path, external_features, monkeypatch):
    from cassini_collector import analysis
    run_import(source_schema, fake_api.url, tmp_path)
    monkeypatch.setattr(analysis, "ANALYZER_VERSION", analysis.ANALYZER_VERSION + 1)

    again = run_import(source_schema, fake_api.url, tmp_path)

    assert len(fake_api.stored) == 6
    analysed = sum(1 for m in fake_api.stored.values() if "acousticAnalysis" in m)
    assert analysed > 0
    assert sum(c.updated for c in again.rows.values()) == analysed
    assert sum(c.created for c in again.rows.values()) == 0
    assert again.complete and "updated" in again.table()


def test_source_connection_is_read_only(source_schema):
    with history.connect_source() as c:
        with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):
            c.execute(sql.SQL("DELETE FROM {}.raw_messages").format(sql.Identifier(source_schema)))


def test_rejected_and_undeliverable_messages_are_reported(source_schema, fake_api, tmp_path):
    fake_api.fail_next = [409]  # first message conflicts with something already in the API

    report = run_import(source_schema, fake_api.url, tmp_path)

    assert sum(c.rejected for c in report.rows.values()) == 1
    assert not report.complete
    assert sum(c.created for c in report.rows.values()) == 5


def test_api_down_leaves_messages_pending_for_a_later_run(source_schema, tmp_path):
    from conftest import FakeIngestApi, free_port
    port = free_port()
    box = Outbox(tmp_path / "history.sqlite3")
    report = history.import_history(box, Delivery(box, f"http://127.0.0.1:{port}", base_delay_s=0.05, max_delay_s=0.1),
                                    schema=source_schema, api_host="verhaert.allthingstalk.io", interval_s=60, max_wait_s=0.3)
    assert sum(c.pending for c in report.rows.values()) == 6 and not report.complete
    box.close()

    with FakeIngestApi(port) as api:
        again = run_import(source_schema, api.url, tmp_path)
        assert again.complete and len(api.stored) == 6


@pytest.mark.skipif(not os.getenv("CASSINI_API_URL_E2E"), reason="set CASSINI_API_URL_E2E to run against a real Cassini.Api")
def test_history_import_against_the_real_api(source_schema, tmp_path):
    url = os.environ["CASSINI_API_URL_E2E"]
    first = run_import(source_schema, url, tmp_path)
    second = run_import(source_schema, url, tmp_path)

    assert first.complete and second.complete
    assert sum(c.duplicate for c in second.rows.values()) == 6


@pytest.mark.skipif(not os.getenv("CASSINI_API_URL_E2E"), reason="set CASSINI_API_URL_E2E to run against a real Cassini.Api")
def test_history_reimport_after_an_analyzer_update_against_the_real_api(source_schema, tmp_path, external_features,
                                                                         monkeypatch):
    from cassini_collector import analysis
    url = os.environ["CASSINI_API_URL_E2E"]
    first = run_import(source_schema, url, tmp_path)
    # The real API keeps results of earlier runs under the same keys: bump above any version stored before.
    monkeypatch.setattr(analysis, "ANALYZER_VERSION", int(time.time()))
    updated = run_import(source_schema, url, tmp_path)
    repeated = run_import(source_schema, url, tmp_path)

    assert first.complete and updated.complete and repeated.complete
    assert sum(c.created for c in updated.rows.values()) == 0
    assert sum(c.updated for c in updated.rows.values()) > 0
    assert sum(c.updated for c in repeated.rows.values()) == 0
    assert sum(c.duplicate for c in repeated.rows.values()) == 6
    print("\n--- run 1\n" + first.table() + "\n--- run 2 (analyzer version bumped)\n" + updated.table()
          + "\n--- run 3 (repeated)\n" + repeated.table())
