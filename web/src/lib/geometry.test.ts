import { polygonBounds, zonesBounds } from "./geometry";

describe("polygonBounds", () => {
  it("returns Leaflet [[south, west], [north, east]] from GeoJSON [lon, lat] rings", () => {
    expect(
      polygonBounds({ type: "Polygon", coordinates: [[[15.7, 50.72], [15.78, 50.71], [15.75, 50.76], [15.7, 50.72]]] }),
    ).toEqual([[50.71, 15.7], [50.76, 15.78]]);
  });
});

describe("zonesBounds", () => {
  const polygon = (coords: number[][]) => ({ type: "Polygon" as const, coordinates: [coords] });

  it("returns the common extent of all zone polygons", () => {
    expect(
      zonesBounds([
        polygon([[30, 50], [31, 50], [31, 51], [30, 50]]),
        polygon([[15.7, 50.72], [15.78, 50.71], [15.75, 50.76], [15.7, 50.72]]),
      ]),
    ).toEqual([[50, 15.7], [51, 31]]);
  });

  it("returns null without zones", () => {
    expect(zonesBounds([])).toBeNull();
  });
});
