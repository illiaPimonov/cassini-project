"""Contract of the optional acousticAnalysis part and of the analyzer input.

The external analyzer reads the `decoded` object of an ingest message. These tests pin which decoded fields it
reads, that the shared mock_v2 fixture provides them with the nullability the analyzer accepts, and the known
differences between the decoder output and the analyzer input.
"""
import json

import pytest
from jsonschema import Draft202012Validator, FormatChecker

from cassini_collector import contract, upstream
from conftest import CONTRACTS

# Decoded fields read by the external analyzer: path -> may the value be null?
ANALYZER_INPUT = {
    ("interval", "seconds"): False,
    ("acoustic", "startLevel"): False,
    ("acoustic", "endLevel"): False,
    ("acoustic", "peakLevel"): False,
    ("acoustic", "peakOffsetMs"): False,
    ("acoustic", "widthLeftMs"): True,
    ("acoustic", "widthRightMs"): True,
}
ANALYZER_IMPULSE_INPUT = {"peakLevel": False, "peakOffsetMs": False, "dominantFreqHz": True}
FEATURES = ("peakContrast", "peakPositionRatio", "widthAsymmetryMs", "impulseCount", "maxImpulseLevel",
            "meanImpulseLevel", "impulseTimeSpanMs", "meanDominantFreqHz")


def load(rel: str):
    return json.loads((CONTRACTS / rel).read_text(encoding="utf-8"))


SCHEMA = load("ingest-message.v1.schema.json")
MOCK = load("fixtures/mock_v2.json")


def schema_def(name: str) -> dict:
    return SCHEMA["$defs"][name]


def allows_null(prop: dict) -> bool:
    """Whether a property schema of the decoded part accepts null (follows local $ref and anyOf)."""
    if "$ref" in prop:
        return allows_null(schema_def(prop["$ref"].rsplit("/", 1)[-1]))
    if "anyOf" in prop:
        return any(allows_null(p) for p in prop["anyOf"])
    t = prop.get("type")
    return t == "null" or (isinstance(t, list) and "null" in t)


def errors(message):
    return [f"{list(e.absolute_path)}: {e.message}" for e in
            Draft202012Validator(SCHEMA, format_checker=FormatChecker()).iter_errors(message)]


# ---------- decoded -> analyzer input ----------

@pytest.mark.parametrize(("path", "nullable"), ANALYZER_INPUT.items(), ids=lambda v: ".".join(v) if isinstance(v, tuple) else str(v))
def test_analyzer_input_field_is_required_with_matching_nullability(path, nullable):
    parent, field = path
    parent_schema = schema_def("decoded")["properties"][parent]
    parent_schema = schema_def(parent) if parent == "acoustic" else parent_schema
    assert field in parent_schema["required"]
    assert allows_null(parent_schema["properties"][field]) is nullable
    assert field in MOCK["decoded"][parent]


@pytest.mark.parametrize(("field", "nullable"), ANALYZER_IMPULSE_INPUT.items())
def test_analyzer_impulse_input_is_required_with_matching_nullability(field, nullable):
    impulse = schema_def("impulse")
    assert field in impulse["required"]
    assert allows_null(impulse["properties"][field]) is nullable
    assert all(field in i for i in MOCK["decoded"]["impulses"])


def test_interval_is_in_seconds_while_offsets_are_in_ms():
    d = MOCK["decoded"]
    assert d["interval"]["seconds"] == 60
    assert d["acoustic"]["peakOffsetMs"] <= d["interval"]["seconds"] * 1000
    assert all(i["peakOffsetMs"] <= d["interval"]["seconds"] * 1000 for i in d["impulses"])


def test_undetermined_frequency_is_null_in_decoded_not_zero():
    """Frequency code 0 means 'not determined': the decoder sends null, the analyzer then leaves it out."""
    i1, i2 = MOCK["decoded"]["impulses"]
    assert MOCK["decoded"]["codes"]["imp_dominant_frequency_2"] == 0
    assert (i1["dominantFreqHz"], i2["dominantFreqHz"]) == (1000.0, None)


def test_periodic_block_lists_no_impulses_for_the_analyzer():
    """A periodic block only has aggregates (acoustic.periodic*): decoded.impulses is empty although impulses
    were detected, so an impulse count of 0 from the analyzer would be wrong for it (the adapter reports null)."""
    codes = {"start_time_ms": 200000, "sensor_type": 0, "clipping": 0, "slow_start_level": 20, "slow_end_level": 30,
             "slow_peak_level": 200, "slow_peak_offset": 1000, "slow_width_left": 40, "slow_width_right": 50,
             "slow_low_share": 10, "slow_mid_share": 20, "impulse_type": 3, "imp_first_peak_offset": 10,
             "imp_mean_period": 100, "imp_impulse_count": 5, "imp_mean_peak_level": 150, "imp_period_jitter": 3,
             "imp_mean_duration": 4, "imp_dominant_frequency": 8}
    msg = {"at": "2026-11-28T10:05:00.000Z", "value": {"payload": upstream.decoder.encode_payload(codes).hex()}}
    m = contract.build_message(source_system="cassini-mock", device_id="d", asset="payload", msg=msg,
                               simulated=True, payload_format="v2", interval_s=60)
    d = m["decoded"]
    assert d["acoustic"]["impulseTypeName"] == "periodic"
    assert d["acoustic"]["periodicImpulseCount"] == 5
    assert d["impulses"] == []


def test_fixture_features_are_what_the_external_analyzer_computes(external_features):
    """Analyzer keys are snake_case; the contract uses the camelCase of the same name."""
    computed = external_features(MOCK["decoded"])
    assert {contract._camel(k) for k in computed} == set(FEATURES)
    assert {contract._camel(k): v for k, v in computed.items()} == MOCK["acousticAnalysis"]["features"]


# ---------- acousticAnalysis in the schema ----------

def test_mock_v2_with_analysis_is_schema_valid_and_the_field_is_optional():
    assert errors(MOCK) == []
    assert errors({k: v for k, v in MOCK.items() if k != "acousticAnalysis"}) == []
    assert MOCK["acousticAnalysis"]["analyzerVersion"] == 1 and MOCK["acousticAnalysis"]["status"] == "ok"


def test_failed_analysis_is_schema_valid():
    failed = dict(MOCK, acousticAnalysis={"analyzerVersion": 1, "status": "failed", "errorCode": "invalid_input",
                                          "features": None})
    assert errors(failed) == []


def with_analysis(base: dict, **change) -> dict:
    analysis = dict(MOCK["acousticAnalysis"], **change)
    return dict(base, acousticAnalysis={k: v for k, v in analysis.items() if v is not ...})


def with_feature(**change) -> dict:
    return with_analysis(MOCK, features=dict(MOCK["acousticAnalysis"]["features"], **change))


def without_feature(name: str) -> dict:
    return with_analysis(MOCK, features={k: v for k, v in MOCK["acousticAnalysis"]["features"].items() if k != name})


def gnss() -> dict:
    d = dict(MOCK["decoded"], sensorType=2, sensorTypeName="gnss", acoustic=None, impulses=[])
    return dict(MOCK, decoded=d)


BROKEN = {
    "version 0": with_analysis(MOCK, analyzerVersion=0),
    "version string": with_analysis(MOCK, analyzerVersion="1"),
    "status stale on ingest": with_analysis(MOCK, status="stale"),
    "ok with errorCode": with_analysis(MOCK, errorCode="x"),
    "ok without features": with_analysis(MOCK, features=None),
    "failed without errorCode": with_analysis(MOCK, status="failed", features=None),
    "failed with features": with_analysis(MOCK, status="failed", errorCode="invalid_input"),
    "bad errorCode": with_analysis(MOCK, status="failed", errorCode="Bad Code", features=None),
    "features missing": with_analysis(MOCK, features=...),
    "unknown analysis field": with_analysis(MOCK, extra=1),
    "unknown feature": with_feature(extra=1),
    "feature missing": without_feature("meanDominantFreqHz"),
    "ratio > 1": with_feature(peakPositionRatio=1.5),
    "negative ms": with_feature(impulseTimeSpanMs=-1),
    "level > 255": with_feature(maxImpulseLevel=256),
    "fractional count": with_feature(impulseCount=1.5),
    "on demo_sketch": with_analysis(load("fixtures/demo_sketch.json")),
    "on decode_error": with_analysis(load("fixtures/decode_error.json")),
    "on gnss": with_analysis(gnss()),
}


@pytest.mark.parametrize("name", BROKEN)
def test_schema_rejects_broken_analysis(name):
    assert errors(BROKEN[name]), name


def test_analysis_serializes_without_nan():
    json.dumps(MOCK["acousticAnalysis"], allow_nan=False)
    with pytest.raises(ValueError):
        json.dumps(with_feature(meanImpulseLevel=float("nan")), allow_nan=False)
