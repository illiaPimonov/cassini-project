"""Platform message -> upstream decoding -> ingest message -> durable queue -> API."""
from __future__ import annotations

import logging

from .contract import build_message
from .delivery import Delivery
from .outbox import Outbox

log = logging.getLogger("collector")


class Pipeline:
    """Same handle(asset, msg, source, simulated) shape as the upstream Collector, so att_client.run_mqtt can drive it."""

    def __init__(self, outbox: Outbox, delivery: Delivery, *, source_system: str, device_id: str, interval_s: int,
                 payload_format: str = "v2", kineis_device_id: str | None = None, mock_source_system: str = "cassini-mock"):
        self.outbox, self.delivery = outbox, delivery
        self.source_system, self.mock_source_system = source_system, mock_source_system
        self.device_id, self.interval_s = device_id, interval_s
        self.payload_format, self.kineis_device_id = payload_format, kineis_device_id

    def handle(self, asset: str, msg: dict, source: str, simulated: bool = False) -> str:
        """`source` is the transport (mqtt, http, mock); it is not part of the message or its key."""
        message = build_message(
            source_system=self.mock_source_system if simulated else self.source_system,
            device_id=self.device_id, asset=asset, msg=msg, simulated=simulated,
            payload_format="v2" if simulated else self.payload_format,  # mock data is always protocol v2
            interval_s=self.interval_s, kineis_device_id=None if simulated else self.kineis_device_id)
        if "decodeError" in message:
            log.warning("asset %s at %s: %s", asset, message["platformAt"], message["decodeError"]["message"])
        key = self.outbox.enqueue(message)
        self.delivery.wake.set()
        log.debug("queued %s via %s", key, source)
        return "queued"
