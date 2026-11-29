"""Adapter of the external acoustic analyzer: decoded acoustic v2 -> acousticAnalysis, before the outbox."""
import hashlib
import json
import math

import pytest

from cassini_collector import analysis, contract
from cassini_collector.outbox import Outbox
from test_contract import INPUTS, load

MOCK = load("fixtures/mock_v2.json")


def decoded(**change):
    d = json.loads(json.dumps(MOCK["decoded"]))
    d.update(change)
    return d


def broken(_decoded):
    raise RuntimeError("boom")


# ---------- version and pinned external code ----------

def test_analyzer_version_is_an_ordered_integer():
    assert isinstance(analysis.ANALYZER_VERSION, int) and not isinstance(analysis.ANALYZER_VERSION, bool)
    assert analysis.ANALYZER_VERSION >= 1
    # Integer order, not text order: version 10 is newer than 9.
    assert sorted([10, 9, analysis.ANALYZER_VERSION]) == sorted([analysis.ANALYZER_VERSION, 9, 10], key=int)
    assert analysis.is_newer(10, 9) and not analysis.is_newer(9, 10) and not analysis.is_newer(1, 1)


def test_analyzer_version_is_bumped_when_the_external_analyzer_changes(external_features):
    """ANALYZER_VERSION names the results of the pinned external features module. If this fails, the analyzer
    changed: review the fixture, bump analysis.ANALYZER_VERSION (the API then updates stored results) and the hash."""
    assert analysis.source_sha256(analysis.features_file())[:16] == analysis.ANALYZER_SHA256_PREFIX


def test_missing_checkout_disables_the_analysis_with_a_clear_reason(tmp_path):
    assert analysis.features_file(tmp_path) is None
    assert analysis.analyze(decoded(), extract=None, root=tmp_path) is None


# ---------- results ----------

def test_mock_v2_gives_the_fixture_analysis(external_features):
    assert analysis.analyze(MOCK["decoded"], extract=external_features) == MOCK["acousticAnalysis"]


def test_build_message_adds_the_analysis_and_matches_the_full_fixture(external_features):
    assert contract.build_message(**INPUTS["mock_v2"]) == MOCK


def test_no_impulses_leave_impulse_features_null(external_features):
    d = decoded(impulses=[])
    d["acoustic"] = dict(d["acoustic"], impulseType=0, impulseTypeName="none", dualExtraCount=None)

    f = analysis.analyze(d, extract=external_features)["features"]

    assert f["impulseCount"] == 0  # "none": no impulse was detected, 0 is a fact here
    assert (f["maxImpulseLevel"], f["meanImpulseLevel"], f["impulseTimeSpanMs"], f["meanDominantFreqHz"]) == \
        (None, None, None, None)


def test_unknown_frequency_stays_null(external_features):
    d = decoded()
    for i in d["impulses"]:
        i["dominantFreqHz"] = None

    f = analysis.analyze(d, extract=external_features)["features"]

    assert f["meanDominantFreqHz"] is None
    assert f["impulseCount"] == 2


def test_single_impulse_has_no_time_span(external_features):
    d = decoded(impulses=MOCK["decoded"]["impulses"][:1])
    f = analysis.analyze(d, extract=external_features)["features"]
    assert (f["impulseCount"], f["impulseTimeSpanMs"], f["meanDominantFreqHz"]) == (1, None, 1000.0)


def test_both_widths_known_give_their_asymmetry(external_features):
    d = decoded()
    d["acoustic"] = dict(d["acoustic"], widthLeftMs=300)
    assert analysis.analyze(d, extract=external_features)["features"]["widthAsymmetryMs"] == 500


def test_periodic_block_reports_an_unknown_impulse_count(external_features):
    d = decoded(impulses=[])
    d["acoustic"] = dict(d["acoustic"], impulseType=3, impulseTypeName="periodic", dualExtraCount=None,
                         periodicImpulseCount=5)

    f = analysis.analyze(d, extract=external_features)["features"]

    assert f["impulseCount"] is None
    assert f["peakContrast"] == 170


# ---------- failures never block the message ----------

def test_analyzer_exception_gives_failed_with_error_code():
    assert analysis.analyze(MOCK["decoded"], extract=broken) == {
        "analyzerVersion": analysis.ANALYZER_VERSION, "status": "failed", "errorCode": "analyzer_error", "features": None}


def test_rejected_input_gives_invalid_input(external_features):
    d = decoded()
    d["acoustic"] = dict(d["acoustic"], peakOffsetMs=60_001)
    a = analysis.analyze(d, extract=external_features)
    assert (a["status"], a["errorCode"], a["features"]) == ("failed", "invalid_input", None)


@pytest.mark.parametrize("output", [
    {"peakContrast": 1},                                     # missing and unknown keys
    None,
    "not a dict",
])
def test_unexpected_output_gives_failed(output):
    a = analysis.analyze(MOCK["decoded"], extract=lambda _d: output)
    assert (a["status"], a["errorCode"]) == ("failed", "unexpected_output")


@pytest.mark.parametrize("bad", [math.nan, math.inf, "1", True])
def test_non_finite_or_non_numeric_feature_gives_failed_not_nan(bad):
    def extract(d):
        return dict(analysis_output(), mean_impulse_level=bad)
    a = analysis.analyze(MOCK["decoded"], extract=extract)
    assert (a["status"], a["errorCode"]) == ("failed", "unexpected_output")
    json.dumps(a, allow_nan=False)


def analysis_output():
    return {"peak_contrast": 170, "peak_position_ratio": 0.25, "width_asymmetry_ms": None, "impulse_count": 2,
            "max_impulse_level": 220, "mean_impulse_level": 200.0, "impulse_time_span_ms": 30400,
            "mean_dominant_freq_hz": 1000.0}


def test_analyzer_cannot_change_the_decoded_part():
    def mutating(d):
        d["acoustic"]["peakLevel"] = 0
        d["impulses"].clear()
        return analysis_output()

    d = decoded()
    before = json.loads(json.dumps(d))
    assert analysis.analyze(d, extract=mutating)["status"] == "ok"
    assert d == before


def test_failed_analysis_still_sends_the_packet_and_decoded(monkeypatch, tmp_path):
    monkeypatch.setattr(analysis, "_extractor", lambda: broken)

    m = contract.build_message(**INPUTS["mock_v2"])
    box = Outbox(tmp_path / "q.sqlite3")
    box.enqueue(m)

    (item,) = box.due()
    assert item.body["rawPayload"] == MOCK["rawPayload"]
    assert item.body["decoded"] == MOCK["decoded"]
    assert "decodeError" not in item.body
    assert item.body["acousticAnalysis"]["status"] == "failed"


@pytest.mark.parametrize("name", ["demo_sketch", "decode_error"])
def test_no_analysis_for_raw_only_and_decode_errors(monkeypatch, name):
    calls = []
    monkeypatch.setattr(analysis, "_extractor", lambda: lambda d: calls.append(d) or analysis_output())
    assert "acousticAnalysis" not in contract.build_message(**INPUTS[name])
    assert calls == []


def test_no_analysis_for_other_sensor_types():
    gnss = decoded(sensorType=2, sensorTypeName="gnss", acoustic=None, impulses=[])
    assert analysis.analyze(gnss, extract=lambda d: analysis_output()) is None


# ---------- outbox keeps the analysed body ----------

def test_queued_body_is_sent_unchanged_on_redelivery_and_rejects_nan(monkeypatch, tmp_path):
    calls = []

    def counting(d):
        calls.append(1)
        return analysis_output()

    monkeypatch.setattr(analysis, "_extractor", lambda: counting)
    box = Outbox(tmp_path / "q.sqlite3")
    box.enqueue(contract.build_message(**INPUTS["mock_v2"]))
    (first,) = box.due()
    box.reschedule(first, 0, "api down")
    (again,) = box.due()

    assert again.body == first.body and calls == [1]  # decoded and analysed once, the stored body is resent
    with pytest.raises(ValueError):
        box.enqueue(dict(first.body, acousticAnalysis={"features": {"x": math.nan}}))
