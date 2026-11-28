"""Durable local queue (SQLite) of ingest messages that the API has not confirmed yet.

pending: one row per redelivery key; deleted only after a 2xx from the API.
review:  messages the API rejected (400, 409, other 4xx); kept for a person to look at, never retried.
"""
from __future__ import annotations

import json
import sqlite3
import threading
import time
from dataclasses import dataclass
from pathlib import Path

from .contract import key_text

SCHEMA = """
CREATE TABLE IF NOT EXISTS pending (
    key             TEXT PRIMARY KEY,
    body            TEXT NOT NULL,
    attempts        INTEGER NOT NULL DEFAULT 0,
    next_attempt_at REAL NOT NULL,
    created_at      REAL NOT NULL,
    last_error      TEXT
);
CREATE TABLE IF NOT EXISTS review (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    key         TEXT NOT NULL,
    body        TEXT NOT NULL,
    status      INTEGER NOT NULL,
    response    TEXT,
    created_at  REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS state (
    name  TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""


@dataclass(frozen=True)
class Item:
    key: str
    body: dict
    attempts: int
    next_attempt_at: float
    last_error: str | None


@dataclass(frozen=True)
class ReviewRow:
    key: str
    body: dict
    status: int
    response: str | None
    created_at: float


class Outbox:
    def __init__(self, path: str | Path, clock=time.time):
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.clock = clock
        self.lock = threading.Lock()
        self.conn = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None)
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA synchronous=FULL")  # a confirmed enqueue survives a crash
        self.conn.executescript(SCHEMA)

    def close(self):
        self.conn.close()

    def enqueue(self, message: dict) -> str:
        """Queue a message. The same key with the same body is kept once; a new body (e.g. another decoder
        version) replaces the queued one and is due immediately."""
        key, body, now = key_text(message), json.dumps(message, sort_keys=True), self.clock()
        with self.lock:
            self.conn.execute(
                "INSERT INTO pending (key, body, next_attempt_at, created_at) VALUES (?, ?, ?, ?) "
                "ON CONFLICT (key) DO UPDATE SET body = excluded.body, attempts = 0, last_error = NULL, "
                "next_attempt_at = excluded.next_attempt_at WHERE pending.body <> excluded.body",
                (key, body, now, now))
        return key

    def due(self, limit: int = 100) -> list[Item]:
        with self.lock:
            rows = self.conn.execute(
                "SELECT key, body, attempts, next_attempt_at, last_error FROM pending "
                "WHERE next_attempt_at <= ? ORDER BY next_attempt_at, created_at LIMIT ?", (self.clock(), limit)).fetchall()
        return [Item(k, json.loads(b), a, n, e) for k, b, a, n, e in rows]

    def peek(self) -> Item | None:
        with self.lock:
            row = self.conn.execute("SELECT key, body, attempts, next_attempt_at, last_error FROM pending "
                                    "ORDER BY next_attempt_at, created_at LIMIT 1").fetchone()
        return Item(row[0], json.loads(row[1]), *row[2:]) if row else None

    def next_due_at(self) -> float | None:
        with self.lock:
            row = self.conn.execute("SELECT min(next_attempt_at) FROM pending").fetchone()
        return row[0]

    def delete(self, item: Item):
        with self.lock:  # only the body that was sent; a newer body queued meanwhile stays
            self.conn.execute("DELETE FROM pending WHERE key = ? AND body = ?", (item.key, json.dumps(item.body, sort_keys=True)))

    def reschedule(self, item: Item, delay_s: float, error: str):
        with self.lock:
            self.conn.execute("UPDATE pending SET attempts = attempts + 1, next_attempt_at = ?, last_error = ? "
                              "WHERE key = ?", (self.clock() + delay_s, error[:2000], item.key))

    def to_review(self, item: Item, status: int, response: str):
        body = json.dumps(item.body, sort_keys=True)
        with self.lock, self.conn:
            self.conn.execute("BEGIN IMMEDIATE")
            self.conn.execute("INSERT INTO review (key, body, status, response, created_at) VALUES (?, ?, ?, ?, ?)",
                              (item.key, body, status, response[:4000], self.clock()))
            self.conn.execute("DELETE FROM pending WHERE key = ? AND body = ?", (item.key, body))

    def pending_keys(self) -> set[str]:
        with self.lock:
            return {k for (k,) in self.conn.execute("SELECT key FROM pending")}

    def pending_count(self) -> int:
        with self.lock:
            return self.conn.execute("SELECT count(*) FROM pending").fetchone()[0]

    def review_rows(self) -> list[ReviewRow]:
        with self.lock:
            rows = self.conn.execute("SELECT key, body, status, response, created_at FROM review ORDER BY id").fetchall()
        return [ReviewRow(k, json.loads(b), s, r, c) for k, b, s, r, c in rows]

    def get_state(self, name: str) -> str | None:
        with self.lock:
            row = self.conn.execute("SELECT value FROM state WHERE name = ?", (name,)).fetchone()
        return row[0] if row else None

    def set_state(self, name: str, value: str):
        with self.lock:
            self.conn.execute("INSERT INTO state (name, value) VALUES (?, ?) "
                              "ON CONFLICT (name) DO UPDATE SET value = excluded.value", (name, value))
