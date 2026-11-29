"""Surface change (snow, water or vegetation) between two Sentinel-2 L2A scenes on one grid.

Inputs per scene: B03 (green), B11 (swir16) and the scene classification (SCL), all on the same grid
(same CRS, transform and size; the demo uses EPSG:32633 at 20 m). Digital numbers are turned into
reflectance with the scale and offset of the item metadata (raster:bands); DN 0 is no data.

Snow: SCL = 11 (snow/ice) or NDSI = (B03 - B11) / (B03 + B11) > 0.4.
Water: SCL = 6 (water) or NDWI = (B03 - B08) / (B03 + B08) > 0.2.
Vegetation: NDVI = (B08 - B04) / (B08 + B04) > 0.4, not water.
Excluded from the comparison: SCL 0 (no data), 1 (saturated), 3 (cloud shadow), 8, 9 (cloud), 10 (cirrus).
Change: the surface on exactly one of the two dates, the pixel valid on both. The largest 4-connected component
above a minimum area becomes the contour: rasterio.features.shapes -> holes below the minimum area filled
-> simplify -> EPSG:4326 GeoJSON. The pixel count and area are those of the component itself.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import rasterio
from affine import Affine
from rasterio.crs import CRS
from rasterio.features import shapes
from rasterio.warp import transform_geom
from shapely.geometry import Polygon, mapping, shape
from shapely.geometry.polygon import orient

NDSI_SNOW = 0.4
SCL_SNOW = 11
NDWI_WATER = 0.2
SCL_WATER = 6
NDVI_VEGETATION = 0.4
KINDS = ("snow", "water", "vegetation")
SCL_EXCLUDED = (0, 1, 3, 8, 9, 10)
MAX_VERTICES = 1000  # the API limit for a zone polygon
COORD_DECIMALS = 7   # ~1 cm


class GridMismatch(ValueError):
    """The rasters cannot be compared pixel by pixel."""


@dataclass(frozen=True)
class BandScale:
    scale: float = 1.0
    offset: float = 0.0


@dataclass(frozen=True)
class Scene:
    green: np.ndarray   # B03 digital numbers
    swir: np.ndarray    # B11 digital numbers
    scl: np.ndarray     # scene classification
    green_scale: BandScale
    swir_scale: BandScale
    transform: Affine
    crs: CRS
    red: np.ndarray | None = None   # B04, needed for vegetation
    nir: np.ndarray | None = None   # B08, needed for water and vegetation
    red_scale: BandScale = BandScale()
    nir_scale: BandScale = BandScale()


@dataclass(frozen=True)
class ChangeResult:
    geometry: dict      # GeoJSON Polygon, EPSG:4326, [lon, lat]
    pixels: int         # pixels of the changed component
    area_m2: float      # pixels x pixel area (on the source grid)


def check_same_grid(a: Scene, b: Scene, what: str = "scenes") -> None:
    _check(what, (a.crs, a.transform, a.scl.shape), (b.crs, b.transform, b.scl.shape))


def _check(what: str, a: tuple, b: tuple) -> None:
    (crs_a, tr_a, shape_a), (crs_b, tr_b, shape_b) = a, b
    if crs_a != crs_b:
        raise GridMismatch(f"{what}: CRS differs ({crs_a} vs {crs_b}); export both on the same CRS.")
    if not tr_a.almost_equals(tr_b, precision=1e-9):
        raise GridMismatch(f"{what}: transform differs ({tuple(tr_a)[:6]} vs {tuple(tr_b)[:6]}); "
                           "use the same bbox and resolution.")
    if shape_a != shape_b:
        raise GridMismatch(f"{what}: size differs ({shape_a[0]}x{shape_a[1]} vs {shape_b[0]}x{shape_b[1]} pixels).")


def _reflectance(dn: np.ndarray, s: BandScale) -> np.ndarray:
    out = dn.astype(np.float64) * s.scale + s.offset
    out[dn == 0] = np.nan
    return out


def snow_and_valid(s: Scene) -> tuple[np.ndarray, np.ndarray]:
    """Snow mask and validity mask (valid = not excluded by SCL and both bands have data)."""
    green = _reflectance(s.green, s.green_scale)
    swir = _reflectance(s.swir, s.swir_scale)
    valid = ~np.isin(s.scl, SCL_EXCLUDED) & ~np.isnan(green) & ~np.isnan(swir)
    total = green + swir
    with np.errstate(divide="ignore", invalid="ignore"):
        ndsi = np.where(total > 0, (green - swir) / total, np.nan)
    snow = ((s.scl == SCL_SNOW) | (np.nan_to_num(ndsi, nan=-1.0) > NDSI_SNOW)) & valid
    return snow, valid


def _index(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Normalised difference (a - b) / (a + b); NaN where undefined."""
    total = a + b
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(total > 0, (a - b) / total, np.nan)


def surface_and_valid(s: Scene, kind: str = "snow") -> tuple[np.ndarray, np.ndarray]:
    """Mask of the surface <kind> and validity mask (not excluded by SCL, all bands used have data)."""
    if kind == "snow":
        return snow_and_valid(s)
    if kind not in KINDS:
        raise ValueError(f"unknown kind {kind!r}; expected one of {KINDS}")
    if s.nir is None or (kind == "vegetation" and s.red is None):
        raise ValueError(f"{kind} needs the {'B04 and ' if kind == 'vegetation' else ''}B08 bands")
    green = _reflectance(s.green, s.green_scale)
    nir = _reflectance(s.nir, s.nir_scale)
    valid = ~np.isin(s.scl, SCL_EXCLUDED) & ~np.isnan(green) & ~np.isnan(nir)
    water = (s.scl == SCL_WATER) | (np.nan_to_num(_index(green, nir), nan=-1.0) > NDWI_WATER)
    if kind == "water":
        return water & valid, valid
    red = _reflectance(s.red, s.red_scale)
    valid &= ~np.isnan(red)
    vegetation = (np.nan_to_num(_index(nir, red), nan=-1.0) > NDVI_VEGETATION) & ~water
    return vegetation & valid, valid


def change_polygon(before: Scene, after: Scene, min_area_m2: float, kind: str = "snow") -> ChangeResult | None:
    """Contour of the largest change of the surface <kind>, or None when nothing changed above the minimum area."""
    check_same_grid(before, after)
    surface_b, valid_b = surface_and_valid(before, kind)
    surface_a, valid_a = surface_and_valid(after, kind)
    change = (surface_b != surface_a) & valid_b & valid_a
    if not change.any():
        return None

    t = before.transform
    pixel_area = abs(t.a * t.e - t.b * t.d)
    components = (shape(g) for g, _ in shapes(change.astype(np.uint8), mask=change, transform=t, connectivity=4))
    largest = max(components, key=lambda p: p.area)
    if largest.area < min_area_m2:
        return None

    contour = Polygon(largest.exterior, [h for h in largest.interiors if Polygon(h).area >= min_area_m2])
    return ChangeResult(
        geometry=_to_wgs84(contour, before.crs, pixel_size=abs(t.a)),
        pixels=round(largest.area / pixel_area),
        area_m2=float(largest.area),
    )


def _to_wgs84(polygon, crs: CRS, pixel_size: float) -> dict:
    tolerance = pixel_size / 2
    while True:
        simple = polygon.simplify(tolerance, preserve_topology=True)
        geo = shape(transform_geom(crs, "EPSG:4326", mapping(simple)))
        geo = orient(geo, sign=1.0)  # exterior counter-clockwise (GeoJSON right-hand rule)
        rings = [geo.exterior, *geo.interiors]
        coords = [[[round(x, COORD_DECIMALS), round(y, COORD_DECIMALS)] for x, y in r.coords] for r in rings]
        candidate = shape({"type": "Polygon", "coordinates": coords})
        if candidate.is_valid and candidate.area > 0 and sum(len(r) for r in coords) <= MAX_VERTICES:
            return {"type": "Polygon", "coordinates": coords}
        tolerance *= 2


def read_scene(entry: dict, root: Path) -> Scene:
    """One scene of manifest.json: bands green, swir16 and scl as GeoTIFFs relative to <root>."""
    bands = entry["bands"]
    grids, data, scales = {}, {}, {}
    for name in ("green", "swir16", "scl", "red", "nir"):
        if name not in bands:
            continue
        band = bands[name]
        with rasterio.open(Path(root) / band["file"]) as src:
            data[name] = src.read(1)
            grids[name] = (src.crs, src.transform, (src.height, src.width))
        scales[name] = BandScale(float(band.get("scale", 1.0)), float(band.get("offset", 0.0)))
    for name in [n for n in ("swir16", "scl", "red", "nir") if n in grids]:
        _check(f"{entry.get('id', 'scene')} {name} vs green", grids["green"], grids[name])

    crs, transform, _ = grids["green"]
    return Scene(
        green=data["green"], swir=data["swir16"], scl=data["scl"].astype(np.uint8),
        green_scale=scales["green"], swir_scale=scales["swir16"], transform=transform, crs=crs,
        red=data.get("red"), nir=data.get("nir"),
        red_scale=scales.get("red", BandScale()), nir_scale=scales.get("nir", BandScale()),
    )
