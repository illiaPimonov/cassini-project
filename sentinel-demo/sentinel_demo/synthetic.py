"""Synthetic change on a real frame: a compact, irregular patch of one surface kind, deterministic for a seed.

The patch outline is a star-shaped blob r(theta) = R * (1 + sum a_k cos(k theta + phi_k)), k = 2..6, defined in the
projected CRS, so the same seed gives the same shape on the 20 m analysis grid and the 10 m preview grid.
- snow: snow appears on land (the frame is snow-free);
- water: part of a lake falls dry (exposed bed / salt crust), only where the frame shows water;
- vegetation: vegetation is lost (burnt or cleared ground), only where the frame shows vegetation.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from affine import Affine

from .change import NDVI_VEGETATION, NDWI_WATER, SCL_EXCLUDED, SCL_WATER

L2A_SCALE, L2A_OFFSET = 0.0001, -0.1

# Reflectance of the painted surface; SCL of the patch.
TARGETS = {
    "snow": {"blue": 0.86, "green": 0.84, "red": 0.81, "nir": 0.72, "swir16": 0.08, "scl": 11},
    "water": {"blue": 0.15, "green": 0.18, "red": 0.22, "nir": 0.26, "swir16": 0.32, "scl": 5},
    "vegetation": {"blue": 0.05, "green": 0.06, "red": 0.09, "nir": 0.13, "swir16": 0.22, "scl": 5},
}


@dataclass(frozen=True)
class Patch:
    mask: np.ndarray               # blob on the grid it was made for
    centre: tuple[float, float]    # projected x, y
    radius_m: float


def _shape_params(seed: int):
    rng = np.random.default_rng(seed)
    radius = float(rng.uniform(380, 520))
    harmonics = [(k, float(rng.uniform(0.06, 0.22)) / np.sqrt(k), float(rng.uniform(0, 2 * np.pi))) for k in range(2, 7)]
    return radius, harmonics


def _pixel_centres(shape, transform: Affine):
    rows, cols = np.indices(shape)
    x = transform.c + (cols + 0.5) * transform.a
    y = transform.f + (rows + 0.5) * transform.e
    return x, y


def blob_mask(shape, transform: Affine, centre: tuple[float, float], seed: int) -> np.ndarray:
    radius, harmonics = _shape_params(seed)
    x, y = _pixel_centres(shape, transform)
    dx, dy = x - centre[0], y - centre[1]
    theta = np.arctan2(dy, dx)
    edge = radius * (1 + sum(a * np.cos(k * theta + phi) for k, a, phi in harmonics))
    return np.hypot(dx, dy) <= edge


def _refl(dn):
    return dn.astype(np.float64) * L2A_SCALE + L2A_OFFSET


def _nd(a, b):
    total = a + b
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(total > 0, (a - b) / total, -1.0)


def surface(bands: dict[str, np.ndarray], kind: str) -> np.ndarray:
    """Where the frame shows the surface the patch of <kind> is painted on."""
    scl = bands["scl"]
    valid = ~np.isin(scl, SCL_EXCLUDED) & (bands["green"] > 0)
    water = (scl == SCL_WATER) | (_nd(_refl(bands["green"]), _refl(bands["nir"])) > NDWI_WATER)
    if kind == "water":
        return water & valid
    if kind == "vegetation":
        return (_nd(_refl(bands["nir"]), _refl(bands["red"])) > NDVI_VEGETATION) & ~water & valid
    return valid & ~water  # snow on land


def _box_mean(a: np.ndarray, r: int) -> np.ndarray:
    """Mean of a over a (2r+1)^2 box around each pixel (edges clipped)."""
    padded = np.pad(a.astype(np.float64), r + 1, mode="constant")
    c = padded.cumsum(0).cumsum(1)
    n = 2 * r + 1
    total = c[n:, n:] - c[:-n, n:] - c[n:, :-n] + c[:-n, :-n]
    return total[: a.shape[0], : a.shape[1]] / (n * n)


def make_patch(bands: dict[str, np.ndarray], transform: Affine, kind: str, seed: int) -> Patch:
    """Place the blob of <seed> where the suitable surface is densest, fully inside the window."""
    radius, _ = _shape_params(seed)
    res = abs(transform.a)
    r_px = max(1, int(radius / res))
    fit = int(np.ceil(radius * 1.6 / res))  # the largest blob radius stays inside the window
    shape = bands["scl"].shape
    if min(shape) <= 2 * fit:
        raise ValueError(f"window of {shape} pixels is too small for a patch of {radius:.0f} m")
    score = _box_mean(surface(bands, kind), r_px)
    rows, cols = np.indices(shape)
    inside = (rows >= fit) & (rows < shape[0] - fit) & (cols >= fit) & (cols < shape[1] - fit)
    # Prefer the window centre on ties so the patch stays near the chosen point.
    centre_bias = np.hypot(rows - shape[0] / 2, cols - shape[1] / 2) / max(shape) * 1e-3
    score = np.where(inside, score - centre_bias, -np.inf)
    row, col = np.unravel_index(np.argmax(score), shape)
    if score[row, col] < 0.35:
        raise ValueError(f"no {kind} surface for the patch in this window (best cover {score[row, col]:.2f})")
    x, y = transform @ (col + 0.5, row + 0.5)
    return patch_on_grid(shape, transform, (float(x), float(y)), seed)


def patch_on_grid(shape, transform: Affine, centre: tuple[float, float], seed: int) -> Patch:
    radius, _ = _shape_params(seed)
    return Patch(mask=blob_mask(shape, transform, centre, seed), centre=centre, radius_m=radius)


def apply_patch(bands: dict[str, np.ndarray], patch: Patch, kind: str, seed: int) -> dict[str, np.ndarray]:
    """A copy of the frame with the patch painted on the suitable pixels; everything else is unchanged."""
    where = patch.mask & surface(bands, kind)
    rng = np.random.default_rng(seed + 1)
    texture = 1 + 0.04 * rng.standard_normal(patch.mask.shape)
    out = {k: v.copy() for k, v in bands.items()}
    for name, value in TARGETS[kind].items():
        if name not in out:
            continue
        if name == "scl":
            out[name][where] = value
            continue
        dn = (value * texture + -L2A_OFFSET) / L2A_SCALE
        out[name][where] = np.clip(np.round(dn[where]), 1, 65535).astype(out[name].dtype)
    return out
