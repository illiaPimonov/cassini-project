"""Repeatable import of the existing cassini-client PostgreSQL history through the ingest contract.

Reads the upstream raw_messages table over a read-only connection (the source DB is never changed: no
upstream DB() constructor, which would run CREATE/GRANT), rebuilds each platform message, decodes it with
the upstream decoder and sends it through the same queue and delivery as live data. The redelivery key
makes a repeated run send duplicates only. The report compares source rows and accepted messages per
(payload_format, simulated).
"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field

from .contract import build_message
from .delivery import Delivery
from .outbox import Outbox

MOCK_SOURCE = "cassini-mock"


@dataclass
class Counts:
    source: int = 0
    created: int = 0
    duplicate: int = 0
    rejected: int = 0
    pending: int = 0
    updated: int = 0  # analysis_updated or reprocessed: same message, newer analysis or decoding

    @property
    def accepted(self) -> int:
        return self.created + self.duplicate + self.updated


@dataclass
class Report:
    rows: dict[tuple[str, bool], Counts] = field(default_factory=dict)

    @property
    def complete(self) -> bool:
        return all(c.accepted == c.source for c in self.rows.values())

    def table(self) -> str:
        head = f"{'payload_format':<15}{'simulated':<11}{'source':>8}{'accepted':>10}{'created':>9}{'duplicate':>11}" \
               f"{'updated':>9}{'rejected':>10}{'pending':>9}"
        lines = [head]
        for (fmt, sim), c in sorted(self.rows.items()):
            lines.append(f"{fmt:<15}{str(sim).lower():<11}{c.source:>8}{c.accepted:>10}{c.created:>9}{c.duplicate:>11}"
                         f"{c.updated:>9}{c.rejected:>10}{c.pending:>9}")
        total = Counts(**{f: sum(getattr(c, f) for c in self.rows.values())
                          for f in ("source", "created", "duplicate", "rejected", "pending", "updated")})
        lines.append(f"{'total':<26}{total.source:>8}{total.accepted:>10}{total.created:>9}{total.duplicate:>11}"
                     f"{total.updated:>9}{total.rejected:>10}{total.pending:>9}")
        return "\n".join(lines)

    def as_json(self) -> str:
        return json.dumps([{"payloadFormat": f, "simulated": s, **c.__dict__, "accepted": c.accepted}
                           for (f, s), c in sorted(self.rows.items())])


def connect_source(conninfo: str = ""):
    """Read-only connection to the cassini-client database (PG* variables, like the upstream client)."""
    import psycopg
    return psycopg.connect(conninfo, autocommit=True, options="-c default_transaction_read_only=on")


def source_rows(schema: str, conninfo: str = ""):
    from psycopg import sql
    with connect_source(conninfo) as c:
        has_format = c.execute(
            "SELECT 1 FROM information_schema.columns WHERE table_schema = %s AND table_name = 'raw_messages' "
            "AND column_name = 'payload_format'", (schema,)).fetchone() is not None
        fmt = sql.SQL("payload_format") if has_format else sql.SQL("'v2'")  # schema < v4 had only v2
        q = sql.SQL("SELECT device_id, asset, raw_json, platform_ts, simulated, {} FROM {}.raw_messages ORDER BY id") \
            .format(fmt, sql.Identifier(schema))
        yield from c.execute(q)


def import_history(outbox: Outbox, delivery: Delivery, *, schema: str, api_host: str, interval_s: int,
                   max_wait_s: float, kineis_device_id: str | None = None, conninfo: str = "") -> Report:
    report = Report()
    groups: dict[str, Counts] = {}
    for device_id, asset, raw_json, platform_ts, simulated, payload_format in source_rows(schema, conninfo):
        msg = json.loads(raw_json) if isinstance(raw_json, str) else dict(raw_json)
        msg["at"] = platform_ts  # the source's own normalized key column
        message = build_message(
            source_system=MOCK_SOURCE if simulated else f"allthingstalk:{api_host}", device_id=device_id, asset=asset,
            msg=msg, simulated=bool(simulated), payload_format=payload_format, interval_s=interval_s,
            kineis_device_id=None if simulated else kineis_device_id)
        counts = report.rows.setdefault((payload_format, bool(simulated)), Counts())
        counts.source += 1
        groups[outbox.enqueue(message)] = counts

    def record(item, outcome, status):
        counts = groups.get(item.key)
        if counts is None:
            return  # left over from another run or command
        if outcome == "sent":
            if status == 201:
                counts.created += 1
            elif delivery.last_api_outcome in ("analysis_updated", "reprocessed"):
                counts.updated += 1
            else:
                counts.duplicate += 1
        elif outcome == "review":
            counts.rejected += 1

    delivery.on_result = record
    try:
        delivery.flush(max_wait_s=max_wait_s)
    finally:
        delivery.on_result = None
    for key in outbox.pending_keys():
        if key in groups:
            groups[key].pending += 1
    return report


def main(outbox: Outbox, delivery: Delivery, args) -> int:
    report = import_history(outbox, delivery, schema=args.schema, api_host=os.getenv("ATT_API_HOST", "verhaert.allthingstalk.io").strip(),
                            interval_s=int(os.getenv("ATT_OBSERVATION_INTERVAL_S", "60")), max_wait_s=args.max_wait,
                            kineis_device_id=args.kineis_device_id)
    print(report.as_json() if args.json else report.table())
    return 0 if report.complete else 2



