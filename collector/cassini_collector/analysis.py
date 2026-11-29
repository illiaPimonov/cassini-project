"""Adapter of the external acoustic analyzer: decoded acoustic v2 -> optional `acousticAnalysis`.

The analyzer is a separate local checkout (SENSOR_ANALYSIS_DIR, default ../sensor-analysis next to
cassini-project). Only its features module (src/<package>/processing/features.py) is loaded, from its file;
it is never installed or copied into this repository. It is called once per message, after a successful
decoding and before the message goes to the outbox, so a redelivery resends the stored body.

    python -m cassini_collector.analysis --check   # fails if the checkout is missing or its features module changed
"""
from __future__ import annotations

import copy
import hashlib
import importlib.util
import logging
import math
import os
import sys
from pathlib import Path

log = logging.getLogger("collector.analysis")

# Ordered version of the results of the pinned features module (sha256 prefix below, checked by a test and by
# the image build). Bump it when that module changes: the API then replaces stored results with newer ones.
ANALYZER_VERSION = 1
ANALYZER_SHA256_PREFIX = "329dd8f4fb7a1728"

ANALYZER_DIR = Path(os.getenv("SENSOR_ANALYSIS_DIR") or Path(__file__).resolve().parents[3] / "sensor-analysis").resolve()
FEATURES_GLOB = "src/*/processing/features.py"

# Analyzer output key -> contract feature name (contracts/ingest-message.v1.schema.json, $defs/analysisFeatures).
FEATURES = {
    "peak_contrast": "peakContrast",
    "peak_position_ratio": "peakPositionRatio",
    "width_asymmetry_ms": "widthAsymmetryMs",
    "impulse_count": "impulseCount",
    "max_impulse_level": "maxImpulseLevel",
    "mean_impulse_level": "meanImpulseLevel",
    "impulse_time_span_ms": "impulseTimeSpanMs",
    "mean_dominant_freq_hz": "meanDominantFreqHz",
}
REQUIRED = {"peak_contrast", "peak_position_ratio"}  # always computed; the others may be None (unknown)


def is_newer(version: int, than: int) -> bool:
    """Analyzer versions are integers compared numerically."""
    return int(version) > int(than)


def features_file(root: Path | None = None) -> Path | None:
    found = sorted((root or ANALYZER_DIR).glob(FEATURES_GLOB))
    return found[0] if len(found) == 1 else None


def source_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_extractor(root: Path | None = None):
    """extract_features of the external analyzer, or None when the checkout is not there."""
    path = features_file(root)
    if path is None:
        return None
    spec = importlib.util.spec_from_file_location("external_analyzer_features", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.extract_features


_cached: list = []


def _extractor():
    if not _cached:
        extract = load_extractor()
        if extract is None:
            log.warning("external analyzer not found at %s (set SENSOR_ANALYSIS_DIR): acousticAnalysis is not sent",
                        ANALYZER_DIR)
        _cached.append(extract)
    return _cached[0]


class _UnexpectedOutput(Exception):
    pass


def _number(value, nullable: bool):
    if value is None and nullable:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise _UnexpectedOutput
    return value


def _features(raw, acoustic: dict) -> dict:
    if not isinstance(raw, dict) or set(raw) != set(FEATURES):
        raise _UnexpectedOutput
    out = {FEATURES[k]: _number(v, nullable=k not in REQUIRED) for k, v in raw.items()}
    if out["impulseCount"] is not None and (not isinstance(out["impulseCount"], int) or out["impulseCount"] < 0):
        raise _UnexpectedOutput
    if acoustic.get("impulseTypeName") == "periodic":
        # A periodic block lists no impulses in decoded.impulses: their number is unknown here, not 0.
        out["impulseCount"] = None
    return {FEATURES[k]: out[FEATURES[k]] for k in FEATURES}


def _failed(code: str) -> dict:
    return {"analyzerVersion": ANALYZER_VERSION, "status": "failed", "errorCode": code, "features": None}


def analyze(decoded: dict, *, extract=..., root: Path | None = None) -> dict | None:
    """`acousticAnalysis` for a decoded acoustic payload; None for other sensor types or without the analyzer.

    Never raises: an analyzer failure becomes status failed with a short errorCode, the message is still sent."""
    if decoded.get("sensorType") != 0 or not isinstance(decoded.get("acoustic"), dict):
        return None
    if extract is ...:
        extract = _extractor() if root is None else load_extractor(root)
    if extract is None:
        return None
    try:
        raw = extract(copy.deepcopy(decoded))  # the analyzer must not change what is sent as decoded
    except ValueError as e:
        log.warning("analyzer rejected the decoded input: %s", e)
        return _failed("invalid_input")
    except Exception:  # noqa: BLE001 - any analyzer bug must not block the queue
        log.exception("analyzer failed")
        return _failed("analyzer_error")
    try:
        features = _features(raw, decoded["acoustic"])
    except _UnexpectedOutput:
        log.warning("analyzer returned an unexpected result: %r", raw)
        return _failed("unexpected_output")
    return {"analyzerVersion": ANALYZER_VERSION, "status": "ok", "features": features}


def check(root: Path | None = None) -> str | None:
    """Problem with the external checkout, or None if it is present and matches the pinned hash."""
    path = features_file(root)
    if path is None:
        return f"external analyzer not found at {root or ANALYZER_DIR} (expected {FEATURES_GLOB})"
    digest = source_sha256(path)[:16]
    if digest != ANALYZER_SHA256_PREFIX:
        return (f"external analyzer features module changed (sha256 {digest}, pinned {ANALYZER_SHA256_PREFIX}): "
                "review it and bump ANALYZER_VERSION")
    return None


if __name__ == "__main__":
    if sys.argv[1:] != ["--check"]:
        sys.exit(__doc__)
    problem = check()
    print(problem or f"external analyzer ok (version {ANALYZER_VERSION})", file=sys.stderr if problem else sys.stdout)
    sys.exit(1 if problem else 0)
