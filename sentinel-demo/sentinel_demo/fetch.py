"""Fetch two Sentinel-2 L2A scenes into demo/sentinel2/ (GeoTIFFs on one grid + manifest.json).

Sources:
- earth-search: public STAC of Cloud-Optimized GeoTIFFs on AWS Open Data, no credentials; only the AOI window
  is read (HTTP range requests through GDAL).
- cdse: Copernicus Data Space Process API; needs CDSE_CLIENT_ID and CDSE_CLIENT_SECRET (not wired up yet).
- synthetic: two generated scenes, for offline technical checks only.
After fetching, the demo itself (`run`) works from these files without network access.
"""
from __future__ import annotations

import json
import math
import os
from pathlib import Path

import numpy as np
import rasterio
import requests
from affine import Affine
from rasterio.enums import Resampling
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform_bounds

from . import config

GDAL_ENV = {
    "AWS_NO_SIGN_REQUEST": "YES",
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif",
    "GDAL_HTTP_MAX_RETRY": "4",
    "GDAL_HTTP_RETRY_DELAY": "1",
}
RESAMPLING = {"green": Resampling.average, "swir16": Resampling.nearest, "scl": Resampling.nearest}


def target_grid(bbox=config.AOI_BBOX, crs=config.CRS, res=config.RESOLUTION_M) -> tuple[Affine, int, int]:
    """AOI in the target CRS, snapped outward to the resolution (aligned with the Sentinel-2 tile grid)."""
    west, south, east, north = transform_bounds("EPSG:4326", crs, *bbox, densify_pts=21)
    west, south = math.floor(west / res) * res, math.floor(south / res) * res
    east, north = math.ceil(east / res) * res, math.ceil(north / res) * res
    return Affine(res, 0, west, 0, -res, north), int((north - south) / res), int((east - west) / res)


def write_band(path: Path, data: np.ndarray, transform: Affine, crs: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(path, "w", driver="GTiff", width=data.shape[1], height=data.shape[0], count=1,
                       dtype=data.dtype, crs=crs, transform=transform, nodata=0, compress="deflate") as dst:
        dst.write(data, 1)


def write_manifest(out: Path, manifest: dict) -> None:
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False, allow_nan=False) + "\n")


def _manifest(source: str, synthetic: bool, scenes: list[dict], **extra) -> dict:
    return {
        "scenario": config.SCENARIO,
        "source": source,
        "synthetic": synthetic,
        "bbox": list(config.AOI_BBOX),
        "crs": config.CRS,
        "resolution": config.RESOLUTION_M,
        "scenes": scenes,
        **extra,
    }


def stac_item(item_id: str) -> dict:
    r = requests.get(f"{config.STAC_URL}/collections/{config.STAC_COLLECTION}/items/{item_id}", timeout=60)
    r.raise_for_status()
    return r.json()


def fetch_earth_search(out: Path, before: str, after: str) -> dict:
    transform, height, width = target_grid()
    scenes = []
    with rasterio.Env(**GDAL_ENV):
        for role, item_id in (("before", before), ("after", after)):
            item = stac_item(item_id)
            bands = {}
            for key, file_name in config.BANDS.items():
                asset = item["assets"][key]
                meta = (asset.get("raster:bands") or [{}])[0]
                with rasterio.open(asset["href"]) as src, WarpedVRT(
                        src, crs=config.CRS, transform=transform, width=width, height=height,
                        resampling=RESAMPLING[key], src_nodata=0, nodata=0) as vrt:
                    data = vrt.read(1)
                write_band(out / role / file_name, data, transform, config.CRS)
                band = {"file": f"{role}/{file_name}", "href": asset["href"]}
                if "scale" in meta or "offset" in meta:
                    band |= {"scale": meta.get("scale", 1.0), "offset": meta.get("offset", 0.0)}
                bands[key] = band
            props = item["properties"]
            scenes.append({
                "role": role, "id": item_id, "datetime": props["datetime"],
                "processingBaseline": props.get("s2:processing_baseline"), "productUri": props.get("s2:product_uri"),
                "bands": bands,
            })
    year = scenes[-1]["datetime"][:4]
    manifest = _manifest("earth-search", False, scenes, method="earth-search STAC COG window",
                         attribution=f"Contains modified Copernicus Sentinel data {year}")
    write_manifest(out, manifest)
    return manifest


def fetch_synthetic(out: Path) -> dict:
    """Two generated scenes: snow everywhere, then a melted compact patch. No Copernicus data is used."""
    transform, height, width = target_grid()
    rows, cols = np.mgrid[0:height, 0:width]
    patch = ((rows - height * 0.45) / (height * 0.18)) ** 2 + ((cols - width * 0.55) / (width * 0.12)) ** 2 <= 1
    snow = {"green": 9000, "swir16": 1300, "scl": 11}
    ground = {"green": 1600, "swir16": 3600, "scl": 4}
    scenes = []
    for role, dt in (("before", "2025-03-22T10:00:00Z"), ("after", "2025-04-27T10:00:00Z")):
        bands = {}
        for key, file_name in config.BANDS.items():
            dtype = np.uint8 if key == "scl" else np.uint16
            data = np.full((height, width), snow[key], dtype=dtype)
            if role == "after":
                data[patch] = ground[key]
            write_band(out / role / file_name, data, transform, config.CRS)
            bands[key] = {"file": f"{role}/{file_name}"} | ({} if key == "scl" else {"scale": 0.0001, "offset": -0.1})
        scenes.append({"role": role, "id": f"SYNTHETIC_{role.upper()}", "datetime": dt, "bands": bands})
    manifest = _manifest("synthetic", True, scenes, method="generated rasters (no Copernicus data)")
    write_manifest(out, manifest)
    return manifest


def fetch_cdse(out: Path, before: str, after: str) -> dict:
    if not (os.environ.get("CDSE_CLIENT_ID") and os.environ.get("CDSE_CLIENT_SECRET")):
        raise SystemExit("cdse: set CDSE_CLIENT_ID and CDSE_CLIENT_SECRET in the local environment.")
    raise SystemExit("cdse: the Process API source is not implemented yet; use --source earth-search.")
