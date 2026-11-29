"""Ingest contract v1: output of the upstream cassini-client decoder.py, serialized by the collector,
must match the canonical schema and fixtures in cassini-project/contracts."""
import hashlib
import json

import pytest
from jsonschema import Draft202012Validator, FormatChecker

from cassini_collector import contract, upstream
from conftest import CONTRACTS

SCHEMA_FILE = "ingest-message.v1.schema.json"
FIXTURES = ("mock_v2", "demo_sketch", "decode_error")

# Synthetic acoustic payload: dual impulse block, undefined left width, second impulse > 1024 ms.
MOCK_PAYLOAD = "0c35000507b20fa3ffc0c8a52064b441be86e01d"
MOCK_MSG = {
    "at": "2026-11-28T10:05:00.000Z",
    "value": {
        "payload": MOCK_PAYLOAD,
        "messageDateUtc": "2026-11-28T10:04:58.000Z", "messageUid": "fixture-0001", "satellite": "SIM-1",
        "signalLevel": -121.5, "snr": 12.5, "frequency": 401650000, "modulation": "SIM", "crcOk": True,
        "messageCounter": 1,
        "dopplerPosition": {"dateUtc": "2026-11-28T10:04:58.000Z", "latitude": 50.45, "longitude": 30.52,
                            "altitude": 0, "errorRadius": 500, "locationClass": "2", "numberOfMessages": 3},
    },
}
DEMO_SKETCH_MSG = {"at": "2026-11-28T11:41:57.209Z", "value": "F4082100F20310281F0000000000000000000000"}
BAD_MSG = {"at": "2026-11-28T12:00:00.000Z", "value": {"payload": "0102"}}

COMMON = {"device_id": "fixture-device-001", "asset": "payload", "interval_s": 60}
INPUTS = {
    "mock_v2": dict(COMMON, msg=MOCK_MSG, source_system="cassini-mock", simulated=True, payload_format="v2"),
    "demo_sketch": dict(COMMON, msg=DEMO_SKETCH_MSG, source_system="allthingstalk", simulated=False,
                        payload_format="demo_sketch", kineis_device_id="fixture-kineis-001"),
    "decode_error": dict(COMMON, msg=BAD_MSG, source_system="allthingstalk", simulated=False,
                         payload_format="v2", kineis_device_id="fixture-kineis-001"),
}


def load(rel: str):
    return json.loads((CONTRACTS / rel).read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def validator():
    schema = load(SCHEMA_FILE)
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, format_checker=FormatChecker())


def errors(validator, message):
    return [f"{list(e.absolute_path)}: {e.message}" for e in validator.iter_errors(message)]


@pytest.mark.parametrize("name", FIXTURES)
def test_decoder_output_serializes_to_schema_valid_fixture(validator, name):
    message = contract.build_message(**INPUTS[name])
    text = json.dumps(message)  # must be plain JSON, no datetimes or bytes
    assert errors(validator, json.loads(text)) == []
    expected = load(f"fixtures/{name}.json")
    expected.pop("acousticAnalysis", None)  # decoder part only; test_analysis compares the analysed message
    sent = json.loads(text)
    sent.pop("acousticAnalysis", None)
    assert sent == expected


def test_mock_v2_keeps_features_impulses_and_nulls():
    m = contract.build_message(**INPUTS["mock_v2"])
    d = m["decoded"]
    assert (m["simulated"], m["payloadFormat"], m["rawPayload"]) == (True, "v2", MOCK_MSG["value"])
    assert d["decoderVersion"] == contract.DECODER_VERSION
    assert d["interval"] == {"startAt": "2026-11-28T10:03:20.000Z", "endAt": "2026-11-28T10:04:20.000Z", "seconds": 60}
    a = d["acoustic"]
    assert (a["impulseTypeName"], a["peakOffsetMs"], a["widthLeftMs"], a["widthRightMs"]) == ("dual", 16000, None, 800)
    assert (a["highShare"], a["dualExtraCount"], a["periodicMeanPeriodMs"]) == (33, 1, None)
    i1, i2 = d["impulses"]
    assert (i1["seq"], i1["peakOffsetMs"], i1["peakAt"], i1["durationMaxMs"], i1["dominantFreqHz"]) == \
        (1, 1600, "2026-11-28T10:03:21.600Z", 128, 1000.0)
    assert (i2["seq"], i2["peakAt"], i2["durationMaxMs"], i2["dominantFreqHz"]) == \
        (2, "2026-11-28T10:03:52.000Z", None, None)
    assert d["kineis"]["crcOk"] is True and d["kineis"]["doppler"]["lat"] == 50.45
    assert "warnings" not in d["codes"]


def test_demo_sketch_is_raw_only():
    m = contract.build_message(**INPUTS["demo_sketch"])
    assert "decoded" not in m and "decodeError" not in m
    assert m["rawPayload"] == DEMO_SKETCH_MSG["value"]


def test_decode_error_keeps_original_and_reason():
    m = contract.build_message(**INPUTS["decode_error"])
    assert "decoded" not in m
    assert m["decodeError"] == {"decoderVersion": contract.DECODER_VERSION, "message": "expected 20..23 bytes, got 2"}
    assert m["rawPayload"] == BAD_MSG["value"]


def test_non_payload_value_is_a_decode_error():
    m = contract.build_message(**dict(INPUTS["decode_error"], msg={"at": "2026-11-28T12:00:00Z", "value": True}))
    assert "decoded" not in m and "bool" in m["decodeError"]["message"]


def test_mqtt_and_http_history_give_the_same_message():
    """MQTT wraps the asset value in 'value', HTTP history in 'data' and may drop the zone suffix."""
    mqtt = contract.build_message(**INPUTS["mock_v2"])
    http = contract.build_message(**dict(INPUTS["mock_v2"], msg={"at": "2026-11-28T10:05:00", "data": MOCK_MSG["value"]}))
    assert mqtt == http
    assert contract.redelivery_key(mqtt) == ("cassini-mock", True, "fixture-device-001", "payload",
                                             "2026-11-28T10:05:00.000Z")


def test_missing_platform_timestamp_is_rejected():
    with pytest.raises(ValueError):
        contract.build_message(**dict(INPUTS["mock_v2"], msg={"value": MOCK_MSG["value"]}))


def test_schema_rejects_broken_messages(validator):
    good = load("fixtures/mock_v2.json")
    both = dict(good, decodeError={"decoderVersion": "x", "message": "y"})
    sketch_decoded = dict(good, payloadFormat="demo_sketch")
    v2_without_result = {k: v for k, v in good.items() if k != "decoded"}
    naive_time = dict(good, platformAt="2026-11-28T10:05:00")
    unknown = dict(good, extra=1)
    for bad in (both, sketch_decoded, v2_without_result, naive_time, unknown):
        assert errors(validator, bad), bad


def test_decoder_version_is_bumped_when_upstream_decoder_changes():
    """DECODER_VERSION names the decoding of the pinned upstream decoder.py. If this fails, the decoder changed:
    review the fixtures, bump contract.DECODER_VERSION (the API then reprocesses) and update the hash."""
    source = (upstream.CLIENT_DIR / "decoder.py").read_bytes()
    assert hashlib.sha256(source).hexdigest()[:16] == contract.DECODER_SHA256_PREFIX
