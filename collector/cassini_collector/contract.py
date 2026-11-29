"""Ingest contract v1: one platform message -> JSON for POST /ingest/messages.

Schema: contracts/ingest-message.v1.schema.json. Pure functions, no I/O; decoding is done by the
unchanged upstream decoder.py and split_message. The redelivery key is (sourceSystem, simulated,
deviceExternalId, asset, platformAt): stable across MQTT and HTTP history, without reception time
or random IDs.
"""
from __future__ import annotations

import json
from datetime import timedelta

from . import analysis
from .upstream import decoder, iso, parse_ts, split_message

SCHEMA_VERSION = 1
# Names the decoding produced by the pinned upstream decoder.py (sha256 prefix below, checked by a test).
# Bump it when decoder.py changes: the API then reprocesses stored raw messages instead of returning 409.
DECODER_VERSION = "mvp-kineis-v2/1"
DECODER_SHA256_PREFIX = "b97146314e435537"

def asset_value(msg: dict):
    """MQTT feed sends {"at", "value"}, HTTP history {"at", "data"}: both carry the same asset value."""
    return msg["value"] if "value" in msg else msg.get("data")


# ---------- contract message ----------

def _camel(snake: str) -> str:
    head, *rest = snake.split("_")
    return head + "".join(p.title() for p in rest)


def _str(v):
    return None if v is None else str(v)


def _kineis(meta: dict) -> dict:
    doppler_cols = ("doppler_date_utc", "lat", "lon", "altitude", "error_radius", "location_class", "number_of_messages")
    doppler = None
    if any(meta.get(c) is not None for c in doppler_cols):
        doppler = {
            "at": iso(parse_ts(meta["doppler_date_utc"])) if meta.get("doppler_date_utc") else None,
            "lat": meta.get("lat"), "lon": meta.get("lon"), "altitude": meta.get("altitude"),
            "errorRadius": meta.get("error_radius"), "locationClass": _str(meta.get("location_class")),
            "numberOfMessages": meta.get("number_of_messages"),
        }
    crc = meta.get("crc_ok")
    return {
        "deviceId": _str(meta.get("kineis_device_id")), "messageUid": _str(meta.get("message_uid")),
        "satellite": _str(meta.get("satellite")), "signalLevel": meta.get("signal_level"), "snr": meta.get("snr"),
        "frequency": meta.get("frequency"), "modulation": _str(meta.get("modulation")),
        "crcOk": None if crc is None else bool(crc), "messageCounter": meta.get("message_counter"),
        "doppler": doppler,
    }


def _acoustic(row: dict | None) -> dict | None:
    if row is None:
        return None
    out = {_camel(k): v for k, v in row.items()}
    out["clipping"] = bool(out["clipping"])
    return out


def _impulse(row: dict, start) -> dict:
    out = {"seq": row["idx"]}
    out.update({_camel(k): v for k, v in row.items() if k != "idx"})
    out["peakAt"] = iso(start + timedelta(milliseconds=row["peak_offset_ms"]))
    return {k: out[k] for k in ("seq", "peakOffsetMs", "peakAt", "peakLevel", "durationMs", "durationMaxMs",
                                "attackMs", "decayMs", "dominantFreqHz", "lowShare", "midShare", "highShare")}


def decode(payload, meta: dict, platform_at, interval_s: int) -> dict:
    """Decoded part of the message. Raises decoder.DecodeError if the value is not a v2 payload."""
    if payload is None:
        raise decoder.DecodeError("no payload field in the asset value")
    if not isinstance(payload, (str, list)):
        raise decoder.DecodeError(f"payload is not a hex/base64 string or byte list: {type(payload).__name__}")
    codes = decoder.decode_payload(payload)
    message_at = parse_ts(meta.get("message_date_utc") or platform_at)
    start = decoder.resolve_start_time(codes["start_time_ms"], message_at)
    phys = decoder.to_physical(codes, interval_s)
    return {
        "decoderVersion": DECODER_VERSION,
        "sensorType": codes["sensor_type"],
        "sensorTypeName": codes["sensor_type_name"],
        "payloadHex": decoder.to_bytes(payload).hex(),
        "messageAt": iso(message_at),
        "startTimeMs": codes["start_time_ms"],
        "interval": {"startAt": iso(start), "endAt": iso(start + timedelta(seconds=interval_s)), "seconds": interval_s},
        "templateId": codes.get("template_id"),
        "templateDataHex": codes.get("template_data"),
        "warnings": list(codes["warnings"]),
        "codes": {k: v for k, v in codes.items() if k != "warnings"},
        "kineis": _kineis(meta),
        "acoustic": _acoustic(phys["acoustic"]),
        "impulses": [_impulse(i, start) for i in phys["impulses"]],
    }


def build_message(*, source_system: str, device_id: str, asset: str, msg: dict, simulated: bool,
                  payload_format: str, interval_s: int, kineis_device_id: str | None = None) -> dict:
    """Platform message {"at", "value" | "data"} -> ingest message v1 (plain JSON types only)."""
    if msg.get("at") in (None, ""):
        raise ValueError("platform message has no 'at' timestamp: no stable redelivery key")
    platform_at = iso(parse_ts(msg["at"]))
    value = asset_value(msg)
    out = {
        "schemaVersion": SCHEMA_VERSION,
        "sourceSystem": source_system,
        "deviceExternalId": device_id,
        "asset": asset,
        "platformAt": platform_at,
        "simulated": bool(simulated),
        "payloadFormat": payload_format,
        "rawPayload": value,
    }
    if payload_format != "v2":
        return out  # e.g. demo_sketch: kept raw only, never decoded as protocol v2
    payload, meta = split_message(value)
    if not simulated and not meta.get("kineis_device_id"):
        meta["kineis_device_id"] = kineis_device_id
    try:
        out["decoded"] = decode(payload, meta, platform_at, interval_s)
    except decoder.DecodeError as e:
        out["decodeError"] = {"decoderVersion": DECODER_VERSION, "message": str(e)}
        return out
    # External analysis of a successfully decoded acoustic payload; never raises, absent for other sensor types.
    result = analysis.analyze(out["decoded"])
    if result is not None:
        out["acousticAnalysis"] = result
    return out


def redelivery_key(message: dict) -> tuple:
    return (message["sourceSystem"], message["simulated"], message["deviceExternalId"], message["asset"],
            message["platformAt"])


def body_text(message: dict) -> str:
    """Stored and compared queue body; NaN or Infinity is not JSON and is rejected."""
    return json.dumps(message, sort_keys=True, allow_nan=False)


def key_text(message: dict) -> str:
    """Redelivery key as a compact JSON array, used as the local queue key."""
    return json.dumps(list(redelivery_key(message)), separators=(",", ":"))
