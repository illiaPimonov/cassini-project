"""Deterministic synthetic platform messages (simulated=true), built with the upstream mock_codes and encoder.

The same seed, start and step give the same messages and therefore the same redelivery keys, so a repeated
mock import does not create duplicates.
"""
from __future__ import annotations

import random
from datetime import timedelta

from .upstream import decoder, iso, mock_codes, parse_ts

# Around the civil demo zones in Ukraine (synthetic positions only).
LAT0, LON0 = 49.0, 31.0


def messages(*, count: int, start: str, step_s: int, seed: int, interval_s: int):
    """Yield (asset, {"at", "value"}) like the AllThingsTalk MQTT feed."""
    t0 = parse_ts(start)
    state = random.getstate()
    random.seed(seed)  # upstream mock_codes uses the module-level random generator
    try:
        rnd = random.Random(seed)
        for i in range(count):
            received = t0 + timedelta(seconds=i * step_s)
            begin = received - timedelta(seconds=interval_s + rnd.randint(60, 2400))  # satellite delay
            codes = mock_codes(interval_s)
            codes["start_time_ms"] = (begin.minute * 60 + begin.second) * 1000 + begin.microsecond // 1000
            value = {
                "payload": decoder.encode_payload(codes).hex(),
                "messageDateUtc": iso(received), "messageUid": f"mock-{seed}-{i}", "satellite": f"SIM-{rnd.randint(1, 5)}",
                "signalLevel": round(rnd.uniform(-135, -110), 1), "snr": round(rnd.uniform(2, 20), 1),
                "frequency": round(401.65e6 + rnd.uniform(-15e3, 15e3)), "modulation": "SIM", "crcOk": True,
                "messageCounter": i,
                "dopplerPosition": {"dateUtc": iso(received), "latitude": round(LAT0 + rnd.uniform(-1.5, 1.5), 5),
                                    "longitude": round(LON0 + rnd.uniform(-3, 3), 5), "altitude": 0,
                                    "errorRadius": rnd.choice([250, 500, 1500, 5000]),
                                    "locationClass": rnd.choice(["1", "2", "3"]), "numberOfMessages": rnd.randint(2, 6)},
            }
            yield "mock", {"at": iso(received), "value": value}
    finally:
        random.setstate(state)
