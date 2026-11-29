"""Crimea scenarios: synthetic change patches on a real frame, previews, sound packets and request bodies."""
import json
from datetime import datetime, timedelta

import numpy as np
import pytest
from affine import Affine
from rasterio.crs import CRS
from shapely.geometry import shape

from sentinel_demo import demo, preview, scenarios, sound, synthetic
from sentinel_demo.change import BandScale, Scene, change_polygon

UTM36 = CRS.from_epsg(32636)
RES = 20.0
N = 150  # 3 x 3 km at 20 m
ORIGIN = Affine(RES, 0.0, 600_000.0, 0.0, -RES, 4_925_000.0)
L2A = BandScale(0.0001, -0.1)
DN = lambda reflectance: int(round((reflectance + 0.1) / 0.0001))  # noqa: E731

# Real-looking surfaces (reflectance) for the frame: land with vegetation, a lake in the east half.
LAND = {"blue": 0.05, "green": 0.08, "red": 0.06, "nir": 0.35, "swir16": 0.20, "scl": 4}
WATER = {"blue": 0.06, "green": 0.07, "red": 0.04, "nir": 0.02, "swir16": 0.01, "scl": 6}


def frame(lake_from_col=None) -> dict[str, np.ndarray]:
    rng = np.random.default_rng(1)
    bands = {}
    for k in ("blue", "green", "red", "nir", "swir16"):
        land = np.full((N, N), DN(LAND[k]), dtype=np.float64) * (1 + 0.03 * rng.standard_normal((N, N)))
        bands[k] = land.astype(np.uint16)
        if lake_from_col is not None:
            bands[k][:, lake_from_col:] = DN(WATER[k])
    bands["scl"] = np.full((N, N), 4, dtype=np.uint8)
    if lake_from_col is not None:
        bands["scl"][:, lake_from_col:] = 6
    return bands


def as_scene(bands) -> Scene:
    return Scene(green=bands["green"], swir=bands["swir16"], scl=bands["scl"], green_scale=L2A, swir_scale=L2A,
                 transform=ORIGIN, crs=UTM36, red=bands["red"], nir=bands["nir"], red_scale=L2A, nir_scale=L2A)


SCALES = {k: L2A for k in ("blue", "green", "red", "nir", "swir16")}


def window_polygon():
    x0, y0 = ORIGIN.c, ORIGIN.f
    from shapely.geometry import box
    return box(x0, y0 - N * RES, x0 + N * RES, y0)


# ---------- scenarios ----------

def test_ten_crimea_cases_with_unique_ids_and_all_three_kinds():
    cases = scenarios.CRIMEA

    assert [c.id for c in cases] == [f"crimea-{i:02d}" for i in range(1, 11)]
    assert {c.kind for c in cases} == {"snow", "water", "vegetation"}
    assert [c.kind for c in cases].count("water") == 4
    assert 15 <= sum(c.observations for c in cases) <= 25
    assert all(1 <= c.observations <= 3 for c in cases)
    assert len({c.seed for c in cases}) == 10
    assert all(44.3 < c.lat < 46.0 and 32.4 < c.lon < 36.7 for c in cases)


# ---------- synthetic patch ----------

def test_blob_is_deterministic_irregular_and_differs_by_seed():
    a = synthetic.blob_mask((N, N), ORIGIN, (601_500.0, 4_923_500.0), seed=7)
    again = synthetic.blob_mask((N, N), ORIGIN, (601_500.0, 4_923_500.0), seed=7)
    other = synthetic.blob_mask((N, N), ORIGIN, (601_500.0, 4_923_500.0), seed=8)

    assert np.array_equal(a, again)
    assert not np.array_equal(a, other)
    assert 800 < a.sum() < 3000  # roughly 0.3 - 1.2 km2 at 20 m
    # Not a disc: the blob fills clearly less than the disc of its largest radius.
    rows, cols = np.nonzero(a)
    r_max = np.hypot((rows - rows.mean()) * RES, (cols - cols.mean()) * RES).max()
    assert a.sum() * RES * RES < 0.85 * np.pi * r_max ** 2


@pytest.mark.parametrize("kind,lake", [("snow", None), ("vegetation", None), ("water", 60)])
def test_patch_of_each_kind_gives_a_contour_inside_the_window_on_the_right_surface(kind, lake):
    before = frame(lake_from_col=lake)
    patch = synthetic.make_patch(before, ORIGIN, kind=kind, seed=11)
    after = synthetic.apply_patch(before, patch, kind=kind, seed=11)

    result = change_polygon(as_scene(before), as_scene(after), min_area_m2=20_000, kind=kind)

    assert result is not None
    assert result.area_m2 > 200_000
    contour = shape(result.geometry)
    assert contour.is_valid
    centre_col = (patch.centre[0] - ORIGIN.c) / RES
    if kind == "water":
        assert centre_col > lake  # placed on the lake
        assert result.pixels <= int(patch.mask.sum())
        changed = np.nonzero(patch.mask & (before["scl"] == 6))
        assert result.pixels == len(changed[0])
    else:
        assert result.pixels == int(patch.mask.sum())
    # inside the window (contour in WGS84; compare in the projected grid)
    from rasterio.warp import transform_geom
    projected = shape(transform_geom("EPSG:4326", UTM36, result.geometry))
    assert window_polygon().buffer(1).contains(projected)


def test_patch_is_deterministic_and_leaves_the_rest_of_the_frame_unchanged():
    before = frame()
    a = synthetic.apply_patch(before, synthetic.make_patch(before, ORIGIN, kind="vegetation", seed=3), kind="vegetation", seed=3)
    b = synthetic.apply_patch(before, synthetic.make_patch(before, ORIGIN, kind="vegetation", seed=3), kind="vegetation", seed=3)
    patch = synthetic.make_patch(before, ORIGIN, kind="vegetation", seed=3)

    for k in before:
        assert np.array_equal(a[k], b[k])
        assert np.array_equal(a[k][~patch.mask], before[k][~patch.mask])
    assert not np.array_equal(a["nir"], before["nir"])


def test_no_change_without_a_patch():
    before = frame()
    for kind in ("snow", "water", "vegetation"):
        assert change_polygon(as_scene(before), as_scene(before), min_area_m2=20_000, kind=kind) is None


# ---------- previews ----------

def test_previews_are_512_px_true_colour_and_show_the_patch(tmp_path):
    before = frame()
    patch = synthetic.make_patch(before, ORIGIN, kind="snow", seed=5)
    after = synthetic.apply_patch(before, patch, kind="snow", seed=5)

    paths = preview.write_pair(before, after, SCALES, tmp_path)

    import rasterio
    images = {}
    for role in ("before", "after"):
        assert paths[role] == tmp_path / f"{role}.png"
        with rasterio.open(paths[role]) as src:
            assert (src.width, src.height, src.count, src.dtypes[0]) == (512, 512, 3, "uint8")
            images[role] = src.read()
    diff = np.abs(images["after"].astype(int) - images["before"].astype(int)).sum(axis=0) > 30
    assert 0.02 < diff.mean() < 0.5  # the patch is visible, the rest is the same frame


# ---------- sound ----------

def test_packets_are_deterministic_valid_v2_and_cover_all_impulse_types():
    after_at = "2025-09-22T08:48:04.355000Z"
    all_types = set()
    total = 0
    for case in scenarios.CRIMEA:
        packets = sound.packets(case, after_at)
        assert packets == sound.packets(case, after_at)
        assert len(packets) == case.observations
        for n, p in enumerate(packets, start=1):
            assert p.device == f"sensor-{case.id}-{n}"
            codes = sound.decoder().decode_payload(p.message["value"]["payload"])
            assert codes["sensor_type"] == 0
            assert codes["warnings"] == [] if "warnings" in codes else True
            all_types.add(codes["impulse_type_name"])
            at = datetime.fromisoformat(p.message["at"].replace("Z", "+00:00"))
            start = datetime.fromisoformat(after_at.replace("Z", "+00:00"))
            assert start < at <= start + timedelta(days=1)
        total += len(packets)
    assert all_types == {"none", "single", "dual", "periodic"}
    assert total == sum(c.observations for c in scenarios.CRIMEA)


def test_packets_differ_between_cases_and_lie_in_the_zone():
    a = sound.packets(scenarios.CRIMEA[0], "2025-09-22T08:48:04Z", point=(34.0, 44.4))
    b = sound.packets(scenarios.CRIMEA[1], "2025-09-22T08:48:04Z", point=(34.0, 44.4))

    assert a[0].message["value"]["payload"] != b[0].message["value"]["payload"]
    assert (a[0].message["value"]["dopplerPosition"]["longitude"], a[0].message["value"]["dopplerPosition"]["latitude"]) == (34.0, 44.4)


# ---------- request bodies ----------

def crimea_manifest(case="crimea-04", kind="water"):
    return {
        "scenario": scenarios.SCENARIO, "case": case, "kind": kind, "place": "Lake Sasyk-Sivash",
        "source": "earth-search", "synthetic": True, "bbox": [33.50, 45.17, 33.54, 45.19], "crs": "EPSG:32636",
        "resolution": 20, "attribution": "Contains modified Copernicus Sentinel data 2025",
        "previews": {"before": f"/demo/sentinel2/{case}/before.png", "after": f"/demo/sentinel2/{case}/after.png"},
        "scenes": [
            {"role": "before", "id": "S2A_T36TVR_20250501T084601_L2A", "datetime": "2025-05-01T08:48:00Z"},
            {"role": "after", "id": "S2A_T36TVR_20250501T084601_L2A_SIMULATED", "datetime": "2025-05-01T08:48:00Z",
             "synthetic": True, "sourceSceneId": "S2A_T36TVR_20250501T084601_L2A"},
        ],
    }


def test_crimea_zone_is_labelled_simulated_with_previews_and_the_source_scene():
    m = crimea_manifest()
    ids = demo.demo_ids(m)
    change = demo.ChangeResult(geometry={"type": "Polygon", "coordinates": [[[33.52, 45.18], [33.53, 45.18], [33.53, 45.185], [33.52, 45.18]]]},
                               pixels=900, area_m2=360_000.0)

    body = demo.zone_body(m, change, ids)

    assert body["kind"] == "water"
    assert body["hypothesis"] == "Simulated change on Copernicus Sentinel-2 imagery"
    p = body["provenance"]
    assert p["scenario"] == scenarios.SCENARIO and p["case"] == "crimea-04" and p["synthetic"] is True
    assert p["sourceSceneId"] == "S2A_T36TVR_20250501T084601_L2A"
    assert p["previews"] == m["previews"]
    assert p["crs"] == "EPSG:32636"
    json.dumps(body, allow_nan=False)


def test_crimea_ids_differ_per_case_and_note_names_the_kind():
    a, b = demo.demo_ids(crimea_manifest("crimea-04")), demo.demo_ids(crimea_manifest("crimea-05"))
    assert a.zone != b.zone and a.event != b.event

    note = demo.event_body(demo.zone_body(crimea_manifest(), demo.ChangeResult({"type": "Polygon", "coordinates": []}, 1, 1.0),
                                          a), a)["note"]
    assert note == ("Training scenario. Water surface change detected on Copernicus Sentinel-2 imagery; "
                    "acoustic sensors dispatched to the zone.")
