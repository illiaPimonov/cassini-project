"""Snow change between two Sentinel-2 L2A scenes on one grid: masks, the change contour and grid checks."""
import json

import numpy as np
import pytest
import rasterio
from affine import Affine
from rasterio.crs import CRS
from rasterio.warp import transform as warp_transform
from shapely.geometry import shape

from sentinel_demo.change import (
    BandScale,
    GridMismatch,
    Scene,
    change_polygon,
    check_same_grid,
    read_scene,
    snow_and_valid,
)

UTM33 = CRS.from_epsg(32633)
# 20 m grid in the Krkonose area (UTM 33N), 60 x 80 pixels
ORIGIN = Affine(20.0, 0.0, 540_000.0, 0.0, -20.0, 5_625_000.0)
SHAPE = (60, 80)
L2A = BandScale(scale=0.0001, offset=-0.1)  # processing baseline >= 04.00

SNOW = {"green": 9000, "swir": 1300, "scl": 11}   # reflectance 0.80 / 0.03 -> NDSI ~ 0.93
GROUND = {"green": 1600, "swir": 3600, "scl": 4}  # reflectance 0.06 / 0.26 -> NDSI < 0


def scene(fill=SNOW, patches=(), transform=ORIGIN, shape_=SHAPE, crs=UTM33) -> Scene:
    """A scene filled with one surface; patches are (rows, cols, surface) overrides."""
    bands = {k: np.full(shape_, v, dtype=np.uint16) for k, v in fill.items()}
    for rows, cols, surface in patches:
        for k, v in surface.items():
            bands[k][rows, cols] = v
    return Scene(
        green=bands["green"], swir=bands["swir"], scl=bands["scl"].astype(np.uint8),
        green_scale=L2A, swir_scale=L2A, transform=transform, crs=crs,
    )


def lonlat(x, y):
    lons, lats = warp_transform(UTM33, "EPSG:4326", [x], [y])
    return lons[0], lats[0]


SPOT = (slice(20, 30), slice(30, 45))  # 10 x 15 pixels = 150 px = 60 000 m2


def test_known_spot_gives_a_contour_with_its_area_and_position():
    before = scene()
    after = scene(patches=[(*SPOT, GROUND)])

    result = change_polygon(before, after, min_area_m2=1_000)

    assert result is not None
    assert result.pixels == 150
    assert result.area_m2 == pytest.approx(60_000)
    polygon = shape(result.geometry)
    assert polygon.is_valid and polygon.geom_type == "Polygon"
    # centroid of the spot in UTM: x = 540000 + 37.5 * 20, y = 5625000 - 25 * 20
    lon, lat = lonlat(540_750.0, 5_624_500.0)
    assert polygon.centroid.x == pytest.approx(lon, abs=1e-5)
    assert polygon.centroid.y == pytest.approx(lat, abs=1e-5)
    # GeoJSON order is [lon, lat]: Krkonose is about 15.5 E, 50.7 N
    first = result.geometry["coordinates"][0][0]
    assert 15 < first[0] < 16.5 and 50 < first[1] < 51.5
    assert result.geometry["coordinates"][0][0] == result.geometry["coordinates"][0][-1]


def test_the_largest_component_wins_and_small_noise_is_ignored():
    before = scene()
    after = scene(patches=[(*SPOT, GROUND), (slice(2, 4), slice(2, 4), GROUND)])

    result = change_polygon(before, after, min_area_m2=1_000)

    assert result.pixels == 150


def test_snow_appearing_also_counts_as_change():
    result = change_polygon(scene(fill=GROUND), scene(fill=GROUND, patches=[(*SPOT, SNOW)]), min_area_m2=1_000)

    assert result is not None and result.pixels == 150


def test_no_change_creates_nothing():
    assert change_polygon(scene(), scene(), min_area_m2=1_000) is None


def test_a_change_below_the_minimum_area_creates_nothing():
    after = scene(patches=[(slice(0, 2), slice(0, 2), GROUND)])  # 4 px = 1 600 m2

    assert change_polygon(scene(), after, min_area_m2=2_000) is None


@pytest.mark.parametrize("scl", [0, 1, 3, 8, 9, 10])
def test_cloud_shadow_and_nodata_classes_are_excluded(scl):
    # "snow lost" under cloud (SCL 8/9/10), shadow (3), saturated (1) or no data (0) is not a change
    after = scene(patches=[(*SPOT, {**GROUND, "scl": scl})])

    assert change_polygon(scene(), after, min_area_m2=1_000) is None


def test_zero_digital_numbers_are_nodata():
    after = scene(patches=[(*SPOT, {"green": 0, "swir": 0, "scl": 4})])

    assert change_polygon(scene(), after, min_area_m2=1_000) is None


def test_cloudy_pixels_inside_a_change_are_cut_out():
    after = scene(patches=[(*SPOT, GROUND), (slice(20, 30), slice(30, 35), {**GROUND, "scl": 9})])

    result = change_polygon(scene(), after, min_area_m2=1_000)

    assert result.pixels == 100


def test_snow_mask_uses_scl_11_or_ndsi_above_0_4():
    s = scene(fill=GROUND, patches=[
        (0, 0, {"green": 1600, "swir": 3600, "scl": 11}),  # SCL says snow, NDSI does not
        (0, 1, {"green": 6000, "swir": 1500, "scl": 4}),   # NDSI ~ 0.82 > 0.4
        (0, 2, {"green": 3000, "swir": 2000, "scl": 4}),   # NDSI ~ 0.33
    ])

    snow, valid = snow_and_valid(s)

    assert snow[0, :3].tolist() == [True, True, False]
    assert valid.all()


def test_offset_from_band_metadata_is_applied():
    # DN 1400 / 1100: without the -0.1 offset NDSI = 0.12 (no snow); with it 0.04 / 0.01 -> 0.6 (snow)
    s = scene(fill={"green": 1400, "swir": 1100, "scl": 4})

    snow, _ = snow_and_valid(s)

    assert snow.all()


def test_different_crs_is_a_clear_error():
    with pytest.raises(GridMismatch, match="CRS"):
        check_same_grid(scene(), scene(crs=CRS.from_epsg(32634)))


def test_shifted_transform_is_a_clear_error():
    with pytest.raises(GridMismatch, match="transform"):
        change_polygon(scene(), scene(transform=ORIGIN @ Affine.translation(1, 0)), min_area_m2=1)


def test_different_size_is_a_clear_error():
    with pytest.raises(GridMismatch, match="size"):
        change_polygon(scene(), scene(shape_=(60, 81)), min_area_m2=1)


def write_band(path, data, transform=ORIGIN, crs=UTM33):
    with rasterio.open(path, "w", driver="GTiff", width=data.shape[1], height=data.shape[0], count=1,
                       dtype=data.dtype, crs=crs, transform=transform, nodata=0) as dst:
        dst.write(data, 1)


def scene_dir(tmp_path, name, s: Scene, swir_transform=ORIGIN):
    d = tmp_path / name
    d.mkdir()
    write_band(d / "green.tif", s.green)
    write_band(d / "swir16.tif", s.swir, transform=swir_transform)
    write_band(d / "scl.tif", s.scl)
    return {
        "id": f"S2X_TEST_{name}",
        "bands": {
            "green": {"file": f"{name}/green.tif", "scale": 0.0001, "offset": -0.1},
            "swir16": {"file": f"{name}/swir16.tif", "scale": 0.0001, "offset": -0.1},
            "scl": {"file": f"{name}/scl.tif"},
        },
    }


def test_scene_is_read_from_geotiffs_with_scale_and_offset(tmp_path):
    entry = scene_dir(tmp_path, "before", scene(patches=[(*SPOT, GROUND)]))

    s = read_scene(entry, tmp_path)

    assert s.crs == UTM33 and s.transform == ORIGIN and s.green.shape == SHAPE
    assert s.green_scale == L2A
    snow, valid = snow_and_valid(s)
    assert int((~snow).sum()) == 150 and valid.all()


def test_bands_of_one_scene_on_different_grids_are_a_clear_error(tmp_path):
    entry = scene_dir(tmp_path, "before", scene(), swir_transform=ORIGIN @ Affine.translation(0, 1))

    with pytest.raises(GridMismatch, match="swir16.*transform"):
        read_scene(entry, tmp_path)


def test_result_is_json_serialisable_without_nan():
    result = change_polygon(scene(), scene(patches=[(*SPOT, GROUND)]), min_area_m2=1_000)

    json.dumps(result.geometry, allow_nan=False)


def test_holes_smaller_than_the_minimum_area_are_filled_in_the_contour():
    # a 2 x 2 unchanged island inside the spot: counted out of the pixels, but no hole in the contour
    after = scene(patches=[(*SPOT, GROUND), (slice(24, 26), slice(36, 38), SNOW)])  # hole: 1 600 m2

    result = change_polygon(scene(), after, min_area_m2=2_000)

    assert result.pixels == 146
    assert len(result.geometry["coordinates"]) == 1


def test_holes_above_the_minimum_area_are_kept():
    big = (slice(10, 50), slice(10, 70))
    after = scene(patches=[(*big, GROUND), (slice(20, 30), slice(30, 45), SNOW)])

    result = change_polygon(scene(), after, min_area_m2=1_000)

    assert len(result.geometry["coordinates"]) == 2
