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

/** Common Leaflet bounds of several polygons, or null when there are none. */
export function zonesBounds(geometries: PolygonGeometry[]): [[number, number], [number, number]] | null {
  if (geometries.length === 0) return null;
  const all = geometries.map(polygonBounds);
  return [
    [Math.min(...all.map((b) => b[0][0])), Math.min(...all.map((b) => b[0][1]))],
    [Math.max(...all.map((b) => b[1][0])), Math.max(...all.map((b) => b[1][1]))],
  ];
}
