"""True-colour previews (B04, B03, B02) of a frame and its synthetic copy, as 8-bit PNGs."""
from __future__ import annotations

import warnings
from pathlib import Path

import numpy as np
import rasterio
from rasterio.errors import NotGeoreferencedWarning

from .change import BandScale


def _resize(a: np.ndarray, size: int) -> np.ndarray:
    """Bilinear resize of a 2-D array to size x size."""
    h, w = a.shape
    ys = np.linspace(0, h - 1, size)
    xs = np.linspace(0, w - 1, size)
    y0, x0 = np.floor(ys).astype(int), np.floor(xs).astype(int)
    y1, x1 = np.minimum(y0 + 1, h - 1), np.minimum(x0 + 1, w - 1)
    fy, fx = (ys - y0)[:, None], (xs - x0)[None, :]
    top = a[y0][:, x0] * (1 - fx) + a[y0][:, x1] * fx
    bottom = a[y1][:, x0] * (1 - fx) + a[y1][:, x1] * fx
    return top * (1 - fy) + bottom * fy


def _rgb(bands: dict[str, np.ndarray], scales: dict[str, BandScale]) -> np.ndarray:
    return np.stack([bands[k].astype(np.float64) * scales[k].scale + scales[k].offset for k in ("red", "green", "blue")])


def write_pair(before: dict[str, np.ndarray], after: dict[str, np.ndarray], scales: dict[str, BandScale],
               out_dir: Path, size: int = 512) -> dict[str, Path]:
    """before.png and after.png with one stretch (from the real frame), so only the patch differs."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    rgb_before = _rgb(before, scales)
    lo, hi = np.percentile(rgb_before, 1), np.percentile(rgb_before, 99.5)
    paths = {}
    for role, rgb in (("before", rgb_before), ("after", _rgb(after, scales))):
        stretched = np.clip((rgb - lo) / max(hi - lo, 1e-6), 0, 1) ** (1 / 1.3)
        image = np.stack([_resize(c, size) for c in stretched])
        data = np.round(image * 255).astype(np.uint8)
        path = out_dir / f"{role}.png"
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", NotGeoreferencedWarning)
            with rasterio.open(path, "w", driver="PNG", width=size, height=size, count=3, dtype="uint8") as dst:
                dst.write(data)
        aux = path.with_name(path.name + ".aux.xml")
        if aux.exists():
            aux.unlink()
        paths[role] = path
    return paths
