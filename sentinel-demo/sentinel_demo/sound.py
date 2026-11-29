"""Deterministic synthetic acoustic packets (protocol v2) of the sensors dispatched to an incident zone.

The payload is encoded with the unchanged cassini-client decoder (CASSINI_CLIENT_DIR); the packets then go through
the collector like any platform message (simulated, sourceSystem cassini-mock). Impulse types, levels, band shares
and frequencies vary within the protocol ranges; the seed of the case fixes all of them.
"""
from __future__ import annotations

import importlib.util
import os
import random
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

from .scenarios import Case

INTERVAL_S = 60
IMPULSE_TYPES = ("none", "single", "dual", "periodic")


@lru_cache(maxsize=1)
def decoder():
    """decoder.py of the cassini-client checkout (stdlib only, imported by path)."""
    root = Path(os.environ.get("CASSINI_CLIENT_DIR") or Path(__file__).resolve().parents[3] / "cassini-client")
    path = root / "decoder.py"
    if not path.is_file():
        raise ImportError(f"cassini-client decoder not found at {path}; set CASSINI_CLIENT_DIR")
    spec = importlib.util.spec_from_file_location("cassini_client_decoder", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@dataclass(frozen=True)
class Packet:
    device: str
    message: dict  # {"at", "value"} like the platform feed


def _iso(t: datetime) -> str:
    return t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def _codes(impulse_type: int, rnd: random.Random) -> dict:
    """Protocol-valid acoustic codes (the ranges of the upstream mock generator)."""
    r = rnd.randint
    max_off = min(4094, INTERVAL_S * 1000 // decoder().offset_step_ms(INTERVAL_S))
    lo = r(0, 40)
    c = {"sensor_type": 0, "clipping": int(rnd.random() < 0.1),
         "slow_start_level": r(10, 80), "slow_end_level": r(10, 80), "slow_peak_level": r(80, 255),
         "slow_peak_offset": r(0, max_off),
         "slow_width_left": rnd.choice([r(5, 300), decoder().WIDTH_UNDEFINED]),
         "slow_width_right": rnd.choice([r(5, 300), decoder().WIDTH_UNDEFINED]),
         "slow_low_share": lo, "slow_mid_share": r(0, 63 - lo), "impulse_type": impulse_type}
    if impulse_type == 1:
        lo2 = r(0, 63)
        c.update(imp_peak_offset=r(0, max_off), imp_peak_level=r(100, 255), imp_duration=r(1, 255),
                 imp_attack_time=r(0, 127), imp_decay_time=r(0, 127), imp_dominant_frequency=r(1, 63),
                 imp_low_share=lo2, imp_mid_share=r(0, 63 - lo2))
    elif impulse_type == 2:
        o1 = r(0, max_off - 1)
        c.update(imp_peak_offset_1=o1, imp_peak_level_1=r(100, 255), imp_dominant_frequency_1=r(1, 63),
                 imp_duration_1=r(0, 7), imp_peak_offset_2=r(o1 + 1, max_off), imp_peak_level_2=r(100, 255),
                 imp_dominant_frequency_2=r(1, 63), imp_duration_2=r(0, 7), imp_extra_count=r(0, 3))
    elif impulse_type == 3:
        c.update(imp_first_peak_offset=r(0, 500), imp_mean_period=r(10, 400), imp_impulse_count=r(2, 255),
                 imp_mean_peak_level=r(80, 255), imp_period_jitter=r(0, 255), imp_mean_duration=r(1, 63),
                 imp_dominant_frequency=r(1, 63))
    return c


def packets(case: Case, after_at: str, point: tuple[float, float] | None = None) -> list[Packet]:
    """case.observations packets, sent within one day after the (after) frame; point = (lon, lat) in the zone."""
    lon, lat = point or (case.lon, case.lat)
    start = datetime.fromisoformat(after_at.replace("Z", "+00:00"))
    out = []
    for n in range(1, case.observations + 1):
        rnd = random.Random(case.seed * 100 + n)
        received = start + timedelta(hours=2 + 5 * (n - 1), minutes=rnd.randint(0, 50), seconds=rnd.randint(0, 59))
        begin = received - timedelta(seconds=INTERVAL_S + rnd.randint(60, 2400))  # satellite delay
        codes = _codes((case.seed + n) % 4, rnd)
        codes["start_time_ms"] = (begin.minute * 60 + begin.second) * 1000
        value = {
            "payload": decoder().encode_payload(codes).hex(),
            "messageDateUtc": _iso(received), "messageUid": f"{case.id}-{n}", "satellite": f"SIM-{rnd.randint(1, 5)}",
            "signalLevel": round(rnd.uniform(-135, -110), 1), "snr": round(rnd.uniform(2, 20), 1),
            "frequency": round(401.65e6 + rnd.uniform(-15e3, 15e3)), "modulation": "SIM", "crcOk": True,
            "messageCounter": n,
            "dopplerPosition": {"dateUtc": _iso(received), "latitude": round(lat, 5), "longitude": round(lon, 5),
                                "altitude": 0, "errorRadius": rnd.choice([250, 500, 1500]),
                                "locationClass": rnd.choice(["1", "2", "3"]), "numberOfMessages": rnd.randint(2, 6)},
        }
        out.append(Packet(device=f"sensor-{case.id}-{n}", message={"at": _iso(received + timedelta(seconds=2)), "value": value}))
    return out
