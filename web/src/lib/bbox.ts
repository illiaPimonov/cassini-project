import type { BboxTuple } from "./types";

export interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const round = (v: number) => Math.round(v * 1e6) / 1e6;

/** Map bounds to the API `bbox=west,south,east,north` parameter, clamped to WGS84. */
export function toBboxParam(b: Bounds): string {
  return [
    clamp(b.west, -180, 180),
    clamp(b.south, -90, 90),
    clamp(b.east, -180, 180),
    clamp(b.north, -90, 90),
  ]
    .map(round)
    .join(",");
}

/** Rectangle spanned by two clicked corners, or null when it has no area. */
export function rectangleFromCorners(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): BboxTuple | null {
  const west = round(Math.min(a.lng, b.lng));
  const east = round(Math.max(a.lng, b.lng));
  const south = round(Math.min(a.lat, b.lat));
  const north = round(Math.max(a.lat, b.lat));
  if (west === east || south === north) return null;
  return [west, south, east, north];
}
