"""Sends queued messages to POST /ingest/messages.

2xx                      -> confirmed, removed from the queue
network error, 5xx, 408, 429 -> retried with exponential backoff (base * 2^attempts, capped, with jitter)
400, 409 and other 4xx   -> moved to the review table, never retried
"""
from __future__ import annotations

import logging
import random
import threading
import time

import requests

from .outbox import Item, Outbox

log = logging.getLogger("collector.delivery")

RETRY_STATUSES = {408, 429}


class Delivery:
    def __init__(self, outbox: Outbox, api_url: str, *, clock=None, sleep=time.sleep, jitter=random.random,
                 base_delay_s: float = 1.0, max_delay_s: float = 300.0, timeout_s: float = 10.0):
        self.outbox = outbox
        self.url = api_url.rstrip("/") + "/ingest/messages"
        # One clock for scheduling and waiting: the queue's, unless a test injects another.
        self.clock, self.sleep, self.jitter = clock or outbox.clock, sleep, jitter
        self.base_delay_s, self.max_delay_s, self.timeout_s = base_delay_s, max_delay_s, timeout_s
        self.session = requests.Session()
        self.wake = threading.Event()
        # Optional observer: on_result(item, outcome, http_status or None) after every attempt.
        self.on_result = None
        # "outcome" of the last 2xx response body (created | duplicate | analysis_updated | reprocessed), if any.
        self.last_api_outcome: str | None = None

    def delay_for(self, attempts: int) -> float:
        """Delay before the next attempt after `attempts` failed ones; jitter in [0.5, 1] spreads retries."""
        delay = min(self.max_delay_s, self.base_delay_s * 2 ** attempts)
        return delay * (0.5 + 0.5 * self.jitter())

    def send(self, item: Item) -> str:
        outcome, status = self._send(item)
        if self.on_result:
            self.on_result(item, outcome, status)
        return outcome

    def _send(self, item: Item) -> tuple[str, int | None]:
        try:
            r = self.session.post(self.url, json=item.body, timeout=self.timeout_s)
        except requests.RequestException as e:
            self.outbox.reschedule(item, self.delay_for(item.attempts), f"{type(e).__name__}: {e}")
            return "retry", None
        if 200 <= r.status_code < 300:
            try:
                self.last_api_outcome = r.json().get("outcome")
            except (ValueError, AttributeError):
                self.last_api_outcome = None
            self.outbox.delete(item)
            return "sent", r.status_code
        if r.status_code >= 500 or r.status_code in RETRY_STATUSES:
            self.outbox.reschedule(item, self.delay_for(item.attempts), f"HTTP {r.status_code}: {r.text[:500]}")
            return "retry", r.status_code
        log.warning("message %s rejected with HTTP %s, moved to review: %s", item.key, r.status_code, r.text[:500])
        self.outbox.to_review(item, r.status_code, r.text)
        return "review", r.status_code

    def deliver_due(self) -> dict[str, int]:
        stats = {"sent": 0, "retry": 0, "review": 0}
        for item in self.outbox.due():
            stats[self.send(item)] += 1
        return stats

    def flush(self, max_wait_s: float) -> int:
        """Deliver until the queue is empty or max_wait_s has passed. Returns the number still pending."""
        deadline = self.clock() + max_wait_s
        while True:
            self.deliver_due()
            next_at = self.outbox.next_due_at()
            if next_at is None or next_at > deadline:
                return self.outbox.pending_count()
            self.sleep(max(0.0, next_at - self.clock()))

    def run_forever(self, stop: threading.Event, idle_s: float = 5.0):
        """Background sender for live mode; enqueuers call wake.set() to deliver at once."""
        while not stop.is_set():
            try:
                self.deliver_due()
            except Exception:  # keep the sender alive; the queue keeps the messages
                log.exception("delivery pass failed")
            next_at = self.outbox.next_due_at()
            wait = idle_s if next_at is None else min(idle_s, max(0.0, next_at - self.clock()))
            self.wake.wait(wait)
            self.wake.clear()
