"""cassini-collector: sends cassini-client messages to Cassini.Api POST /ingest/messages.

    python -m cassini_collector mock [--count 20] [--seed 1] [--start ISO] [--step 300] [--max-wait 30]
    python -m cassini_collector replay [--device ID] [--asset payload] [--max-wait 30] < messages.jsonl
                                                           # synthetic platform messages {"at", "value"}, one per line
    python -m cassini_collector flush [--max-wait 30]       # deliver what is queued, then exit
    python -m cassini_collector review                     # messages the API rejected (400/409)
    python -m cassini_collector backfill [--days 7]        # live: HTTP history only (needs ATT_TOKEN)
    python -m cassini_collector run                        # live: backfill + MQTT (needs ATT_TOKEN)
    python -m cassini_collector import-history [--schema public] [--json]   # existing Python DB, read-only

Environment: CASSINI_API_URL (default http://localhost:8080), COLLECTOR_QUEUE (default data/outbox.sqlite3),
CASSINI_CLIENT_DIR (default ../cassini-client), ATT_* as in cassini-client (only for live modes),
COLLECTOR_BASE_DELAY_S / COLLECTOR_MAX_DELAY_S (retry backoff, default 1 / 300).
Exit code: 0 = queue empty, 2 = messages still pending after --max-wait.
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys

from . import mock
from .delivery import Delivery
from .outbox import Outbox
from .pipeline import Pipeline

MOCK_DEVICE = "mock-device-001"


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="cassini_collector", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("-v", "--verbose", action="store_true")
    sub = p.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("mock", help="queue and send deterministic synthetic messages (no ATT_TOKEN needed)")
    m.add_argument("--count", type=int, default=20)
    m.add_argument("--seed", type=int, default=1)
    m.add_argument("--start", default="2026-11-28T00:00:00Z", help="platform time of the first message")
    m.add_argument("--step", type=int, default=300, help="seconds between messages")
    m.add_argument("--max-wait", type=float, default=30)
    rp = sub.add_parser("replay", help="queue and send synthetic platform messages read from stdin (no ATT_TOKEN needed)")
    rp.add_argument("--device", default=os.getenv("ATT_DEVICE_ID") or MOCK_DEVICE)
    rp.add_argument("--asset", default="payload")
    rp.add_argument("--max-wait", type=float, default=30)
    f = sub.add_parser("flush")
    f.add_argument("--max-wait", type=float, default=30)
    sub.add_parser("review")
    b = sub.add_parser("backfill")
    b.add_argument("--days", type=int)
    sub.add_parser("run")
    h = sub.add_parser("import-history", help="send the cassini-client PostgreSQL history (PG* variables) once more")
    h.add_argument("--schema", default=os.getenv("PGSCHEMA", "public"))
    h.add_argument("--max-wait", type=float, default=120)
    h.add_argument("--kineis-device-id", help="Kinéis Device ID for real messages (the source raw rows do not keep it)")
    h.add_argument("--json", action="store_true")
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("urllib3").setLevel(logging.WARNING)

    outbox = Outbox(os.getenv("COLLECTOR_QUEUE", "data/outbox.sqlite3"))
    delivery = Delivery(outbox, os.getenv("CASSINI_API_URL", "http://localhost:8080"),
                        base_delay_s=float(os.getenv("COLLECTOR_BASE_DELAY_S", "1")),
                        max_delay_s=float(os.getenv("COLLECTOR_MAX_DELAY_S", "300")))

    if args.cmd == "review":
        for row in outbox.review_rows():
            print(json.dumps({"key": row.key, "status": row.status, "response": row.response}))
        return 0
    if args.cmd == "import-history":
        from . import history
        return history.main(outbox, delivery, args)
    if args.cmd in ("run", "backfill"):
        from . import live  # imports nothing network-related until a live mode is chosen
        pending = live.run(outbox, delivery, mqtt=args.cmd == "run", days=getattr(args, "days", None))
        return report(outbox, pending)

    if args.cmd == "replay":
        # Same pipeline as mock mode: decoding, analysis, durable queue; always simulated (sourceSystem cassini-mock).
        pipeline = Pipeline(outbox, delivery, source_system="cassini-mock", device_id=args.device,
                            interval_s=int(os.getenv("ATT_OBSERVATION_INTERVAL_S", "60")))
        for line in sys.stdin:
            if line.strip():
                pipeline.handle(args.asset, json.loads(line), "replay", simulated=True)

    if args.cmd == "mock":
        interval_s = int(os.getenv("ATT_OBSERVATION_INTERVAL_S", "60"))
        pipeline = Pipeline(outbox, delivery, source_system="cassini-mock", device_id=os.getenv("ATT_DEVICE_ID") or MOCK_DEVICE,
                            interval_s=interval_s)
        for asset, msg in mock.messages(count=args.count, start=args.start, step_s=args.step, seed=args.seed,
                                        interval_s=interval_s):
            pipeline.handle(asset, msg, "mock", simulated=True)
    return report(outbox, delivery.flush(max_wait_s=args.max_wait))


def report(outbox: Outbox, pending: int) -> int:
    print(json.dumps({"pending": pending, "review": len(outbox.review_rows())}))
    return 0 if pending == 0 else 2


if __name__ == "__main__":
    sys.exit(main())
