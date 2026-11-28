"""Live mode: AllThingsTalk HTTP history backfill + MQTT feed, using the upstream AttApi and run_mqtt unchanged."""
from __future__ import annotations

import logging
import threading
from datetime import datetime, timedelta, timezone

import requests

from .pipeline import Pipeline
from .upstream import att_client, iso, parse_ts

log = logging.getLogger("collector.live")


def source_system(cfg) -> str:
    """Namespace of the real platform instance, e.g. allthingstalk:verhaert.allthingstalk.io."""
    return f"allthingstalk:{cfg.host}"


class LivePipeline(Pipeline):
    def handle(self, asset, msg, source, simulated=False):
        result = super().handle(asset, msg, source, simulated)
        if not simulated and msg.get("at"):
            mark = f"watermark:{asset}"
            at = iso(parse_ts(msg["at"]))
            if (self.outbox.get_state(mark) or "") < at:
                self.outbox.set_state(mark, at)
        return result

    def backfill(self, api, assets: list[dict], days: int | None = None, default_days: int = 7):
        """HTTP history since the last platform time seen per asset (minus a minute), else the last `days`."""
        now = datetime.now(timezone.utc)
        for a in assets:
            last = self.outbox.get_state(f"watermark:{a['name']}")
            frm = parse_ts(last) - timedelta(minutes=1) if last and days is None else now - timedelta(days=days or default_days)
            n = 0
            try:
                for row in api.states(a["id"], iso(frm), iso(now)):
                    self.handle(a["name"], row, "http")
                    n += 1
            except requests.HTTPError as e:
                log.error("backfill %s failed: %s", a["name"], e)
                continue
            log.info("backfill %s: %d messages queued", a["name"], n)


def run(outbox, delivery, *, mqtt: bool, days: int | None):
    cfg = att_client.Config()  # exits when ATT_DEVICE_ID or ATT_TOKEN is missing
    api = att_client.AttApi(cfg)
    assets = api.assets()
    pipeline = LivePipeline(outbox, delivery, source_system=source_system(cfg), device_id=cfg.device_id,
                            interval_s=cfg.interval_s, payload_format=cfg.payload_format,
                            kineis_device_id=api.kineis_device_id())
    stop = threading.Event()
    sender = threading.Thread(target=delivery.run_forever, args=(stop,), daemon=True)
    sender.start()
    try:
        pipeline.backfill(api, assets, days, cfg.backfill_days)
        if mqtt:
            att_client.run_mqtt(cfg, pipeline, api, assets)  # loops forever, reconnects, backfills gaps
        else:
            delivery.wake.set()
            stop.set()
            sender.join()
            return delivery.flush(max_wait_s=60)
    finally:
        stop.set()
    return outbox.pending_count()
