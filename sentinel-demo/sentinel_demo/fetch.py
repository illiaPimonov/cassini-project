"""Fetch the Crimea frames into demo/sentinel2/crimea-NN/ (GeoTIFFs on one grid + manifest.json) and previews.

Source: Earth Search, a public STAC of Cloud-Optimized GeoTIFFs of Sentinel-2 L2A on AWS Open Data, no credentials;
only the 3 x 3 km window is read (HTTP range requests through GDAL). Per case the clearest frame of the season is
taken; the synthetic copy with the patch is written next to it. After fetching, `run` works without network access.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import rasterio
import requests
from affine import Affine
from rasterio.enums import Resampling
from rasterio.vrt import WarpedVRT

from . import config

GDAL_ENV = {
    "AWS_NO_SIGN_REQUEST": "YES",
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif",
    "GDAL_HTTP_MAX_RETRY": "4",
    "GDAL_HTTP_RETRY_DELAY": "1",
}


def write_band(path: Path, data: np.ndarray, transform: Affine, crs: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(path, "w", driver="GTiff", width=data.shape[1], height=data.shape[0], count=1,
                       dtype=data.dtype, crs=crs, transform=transform, nodata=0, compress="deflate") as dst:
        dst.write(data, 1)


def write_manifest(out: Path, manifest: dict) -> None:
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False, allow_nan=False) + "\n")


# ---------- Crimea: one real frame per case + a synthetic copy with a patch ----------

CRIMEA_BANDS = ("blue", "green", "red", "nir", "swir16", "scl")
PREVIEW_BANDS = ("blue", "green", "red", "nir", "scl")
MAX_INVALID_SHARE = 0.01  # clouds, shadows, no data in the window


def point_grid(lon: float, lat: float, crs: str, size_m: float, res: float) -> tuple[Affine, int, int]:
    """A size_m square around the point in <crs>, snapped to <res> (aligned with the Sentinel-2 tile grid)."""
    from rasterio.warp import transform as warp_transform
    xs, ys = warp_transform("EPSG:4326", crs, [lon], [lat])
    n = int(round(size_m / res))
    west = math.floor((xs[0] - size_m / 2) / res) * res
    north = math.ceil((ys[0] + size_m / 2) / res) * res
    return Affine(res, 0, west, 0, -res, north), n, n


def stac_search(case, limit: int = 12) -> list[dict]:
    from . import scenarios
    start, end = scenarios.SEASONS[case.kind]
    r = requests.post(f"{config.STAC_URL}/search", timeout=60, json={
        "collections": [config.STAC_COLLECTION],
        "intersects": {"type": "Point", "coordinates": [case.lon, case.lat]},
        "datetime": f"{start}/{end}",
        "query": {"eo:cloud_cover": {"lt": 10}},
        "sortby": [{"field": "properties.eo:cloud_cover", "direction": "asc"}],
        "limit": limit,
    })
    r.raise_for_status()
    return r.json()["features"]


def item_crs(item: dict) -> str:
    p = item["properties"]
    return p.get("proj:code") or f"EPSG:{p['proj:epsg']}"


def _read_window(item: dict, names, crs: str, transform: Affine, size: int) -> dict[str, np.ndarray]:
    out = {}
    for key in names:
        with rasterio.open(item["assets"][key]["href"]) as src, WarpedVRT(
                src, crs=crs, transform=transform, width=size, height=size,
                resampling=Resampling.nearest if key == "scl" else Resampling.average, src_nodata=0, nodata=0) as vrt:
            data = vrt.read(1)
        out[key] = data.astype(np.uint8) if key == "scl" else data
    return out


def _scales(item: dict) -> dict:
    from .change import BandScale
    out = {}
    for key in ("blue", "green", "red", "nir", "swir16"):
        meta = (item["assets"][key].get("raster:bands") or [{}])[0]
        out[key] = BandScale(float(meta.get("scale", 1.0)), float(meta.get("offset", 0.0)))
    return out


def fetch_crimea_case(case, out_root: Path, web_root: Path) -> dict:
    """Search a nearly cloud-free frame over the point, cut the window, paint the patch, write rasters and previews."""
    
    from . import preview, scenarios, synthetic
    from .change import SCL_EXCLUDED

    out = Path(out_root) / case.id
    with rasterio.Env(**GDAL_ENV):
        for item in stac_search(case):
            crs = item_crs(item)
            transform, size, _ = point_grid(case.lon, case.lat, crs, scenarios.WINDOW_M, scenarios.RESOLUTION_M)
            scl = _read_window(item, ["scl"], crs, transform, size)["scl"]
            if np.isin(scl, SCL_EXCLUDED).mean() > MAX_INVALID_SHARE:
                continue
            before = _read_window(item, CRIMEA_BANDS, crs, transform, size)
            try:
                patch = synthetic.make_patch(before, transform, case.kind, case.seed)
            except ValueError:
                continue
            break
        else:
            raise SystemExit(f"{case.id}: no clear frame with a {case.kind} surface near {case.lat}, {case.lon}")

        after = synthetic.apply_patch(before, patch, case.kind, case.seed)
        # Previews at 10 m, the same blob (defined in the projected CRS) painted on the same frame.
        t10, n10, _ = point_grid(case.lon, case.lat, crs, scenarios.WINDOW_M, scenarios.PREVIEW_RESOLUTION_M)
        before10 = _read_window(item, PREVIEW_BANDS, crs, t10, n10)
        patch10 = synthetic.patch_on_grid(before10["scl"].shape, t10, patch.centre, case.seed)
        after10 = synthetic.apply_patch(before10, patch10, case.kind, case.seed)
    preview.write_pair(before10, after10, _scales(item), Path(web_root) / case.id, size=scenarios.PREVIEW_PX)

    props = item["properties"]
    scenes = []
    for role, bands_data in (("before", before), ("after", after)):
        bands = {}
        for key in CRIMEA_BANDS:
            write_band(out / role / f"{key}.tif", bands_data[key], transform, crs)
            meta = (item["assets"][key].get("raster:bands") or [{}])[0]
            band = {"file": f"{role}/{key}.tif"}
            if role == "before":
                band["href"] = item["assets"][key]["href"]
            if "scale" in meta or "offset" in meta:
                band |= {"scale": meta.get("scale", 1.0), "offset": meta.get("offset", 0.0)}
            bands[key] = band
        scene = {"role": role, "id": item["id"] if role == "before" else f"{item['id']}_SIMULATED",
                 "datetime": props["datetime"], "bands": bands}
        if role == "before":
            scene |= {"cloudCover": props.get("eo:cloud_cover"), "processingBaseline": props.get("s2:processing_baseline"),
                      "productUri": props.get("s2:product_uri")}
        else:
            scene |= {"synthetic": True, "sourceSceneId": item["id"]}
        scenes.append(scene)
    west, south, east, north = transform_bounds(crs, "EPSG:4326", transform.c, transform.f - size * scenarios.RESOLUTION_M,
                                                transform.c + size * scenarios.RESOLUTION_M, transform.f)
    manifest = {
        "scenario": scenarios.SCENARIO, "case": case.id, "kind": case.kind, "place": case.place,
        "point": [case.lon, case.lat], "source": "earth-search", "synthetic": True,
        "bbox": [round(v, 6) for v in (west, south, east, north)], "crs": crs, "resolution": scenarios.RESOLUTION_M,
        "scenes": scenes,
        "patch": {"seed": case.seed, "centre": [round(v, 1) for v in patch.centre], "radiusM": round(patch.radius_m, 1),
                  "changedPixels": int((patch.mask & synthetic.surface(before, case.kind)).sum())},
        "previews": {role: f"/demo/sentinel2/{case.id}/{role}.png" for role in ("before", "after")},
        "method": "earth-search STAC COG window + synthetic patch (simulated change)",
        "attribution": f"Contains modified Copernicus Sentinel data {props['datetime'][:4]}",
    }
    write_manifest(out, manifest)
    return manifest


def fetch_crimea(out_root: Path, web_root: Path, only: list[str] | None = None) -> list[dict]:
    from . import scenarios
    return [fetch_crimea_case(c, out_root, web_root) for c in scenarios.CRIMEA if not only or c.id in only]
