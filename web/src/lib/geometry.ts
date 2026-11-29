import type { PolygonGeometry } from "./types";

/** Leaflet bounds [[south, west], [north, east]] of a GeoJSON polygon ([lon, lat] positions). */
export function polygonBounds(geometry: PolygonGeometry): [[number, number], [number, number]] {
  const points = geometry.coordinates.flat();
  const lons = points.map(([lon]) => lon);
  const lats = points.map(([, lat]) => lat);
  return [
    [Math.min(...lats), Math.min(...lons)],
    [Math.max(...lats), Math.max(...lons)],
  ];
}
