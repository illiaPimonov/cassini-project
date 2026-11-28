"""Durable local queue: a message leaves it only after the API confirmed it with 2xx."""
import json

import pytest

from cassini_collector.delivery import Delivery
from cassini_collector.outbox import Outbox
from conftest import CONTRACTS, FakeIngestApi, free_port

MOCK = json.loads((CONTRACTS / "fixtures" / "mock_v2.json").read_text())
SKETCH = json.loads((CONTRACTS / "fixtures" / "demo_sketch.json").read_text())


class Clock:
    def __init__(self):
        self.now = 1_000.0

    def __call__(self):
        return self.now


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def outbox(tmp_path, clock):
    box = Outbox(tmp_path / "outbox.sqlite3", clock=clock)
    yield box
    box.close()


def delivery(outbox, url, clock, **kw):
    return Delivery(outbox, url, clock=clock, jitter=lambda: 1.0, base_delay_s=1, max_delay_s=60, timeout_s=2, **kw)


def test_enqueued_message_survives_reopening_the_queue(tmp_path, clock):
    path = tmp_path / "q.sqlite3"
    first = Outbox(path, clock=clock)
    first.enqueue(MOCK)
    first.close()

    reopened = Outbox(path, clock=clock)
    assert [i.body for i in reopened.due()] == [MOCK]
    reopened.close()


def test_same_key_is_queued_once(outbox):
    outbox.enqueue(MOCK)
    outbox.enqueue(json.loads(json.dumps(MOCK)))
    outbox.enqueue(SKETCH)

    assert outbox.pending_count() == 2


def test_message_is_deleted_only_after_2xx(outbox, clock, fake_api):
    outbox.enqueue(MOCK)
    fake_api.fail_next = [503]
    d = delivery(outbox, fake_api.url, clock)

    assert d.deliver_due() == {"sent": 0, "retry": 1, "review": 0}
    assert outbox.pending_count() == 1

    clock.now += 1
    assert d.deliver_due() == {"sent": 1, "retry": 0, "review": 0}
    assert outbox.pending_count() == 0
    assert len(fake_api.stored) == 1


def test_network_error_and_5xx_retry_with_exponential_backoff(outbox, clock):
    outbox.enqueue(MOCK)
    d = delivery(outbox, f"http://127.0.0.1:{free_port()}", clock)  # nothing listens there

    delays = []
    for _ in range(8):
        assert d.deliver_due()["retry"] == 1
        item = outbox.peek()
        delays.append(item.next_attempt_at - clock.now)
        assert d.deliver_due() == {"sent": 0, "retry": 0, "review": 0}  # not due yet
        clock.now = item.next_attempt_at

    assert delays == [1, 2, 4, 8, 16, 32, 60, 60]
    assert outbox.peek().attempts == 8
    assert "Connection" in outbox.peek().last_error or "connect" in outbox.peek().last_error.lower()


@pytest.mark.parametrize("status", [500, 502, 503, 504, 408, 429])
def test_retryable_statuses(outbox, clock, fake_api, status):
    outbox.enqueue(MOCK)
    fake_api.fail_next = [status]

    assert delivery(outbox, fake_api.url, clock).deliver_due()["retry"] == 1
    assert outbox.pending_count() == 1


@pytest.mark.parametrize("status", [400, 409, 404, 422])
def test_rejected_message_goes_to_review_without_endless_retries(outbox, clock, fake_api, status):
    outbox.enqueue(MOCK)
    fake_api.fail_next = [status]
    d = delivery(outbox, fake_api.url, clock)

    assert d.deliver_due() == {"sent": 0, "retry": 0, "review": 1}
    clock.now += 10_000
    assert d.deliver_due() == {"sent": 0, "retry": 0, "review": 0}
    assert outbox.pending_count() == 0
    (row,) = outbox.review_rows()
    assert (row.status, row.body) == (status, MOCK)
    assert "injected" in row.response
    assert len(fake_api.requests) == 1


def test_conflict_from_the_real_key_rule_goes_to_review(outbox, clock, fake_api):
    changed = json.loads(json.dumps(MOCK))
    changed["rawPayload"]["snr"] = 1.0
    d = delivery(outbox, fake_api.url, clock)
    outbox.enqueue(MOCK)
    d.deliver_due()

    outbox.enqueue(changed)
    assert d.deliver_due()["review"] == 1
    assert outbox.review_rows()[0].status == 409


def test_flush_waits_for_the_api_to_come_back(tmp_path):
    port = free_port()
    box = Outbox(tmp_path / "real-clock.sqlite3")  # real time: flush really sleeps between attempts
    box.enqueue(MOCK)
    d = Delivery(box, f"http://127.0.0.1:{port}", base_delay_s=0.05, max_delay_s=0.2, timeout_s=1)
    assert d.flush(max_wait_s=0) == 1  # API down: one attempt, still pending

    with FakeIngestApi(port) as api:
        assert d.flush(max_wait_s=10) == 0
        assert len(api.stored) == 1
    box.close()


def test_request_body_is_the_queued_message(outbox, clock, fake_api):
    outbox.enqueue(MOCK)
    delivery(outbox, fake_api.url, clock).deliver_due()

    assert fake_api.requests == [MOCK]
