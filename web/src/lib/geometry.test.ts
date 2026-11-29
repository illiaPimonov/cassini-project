import { polygonBounds } from "./geometry";

describe("polygonBounds", () => {
  it("returns Leaflet [[south, west], [north, east]] from GeoJSON [lon, lat] rings", () => {
    expect(
      polygonBounds({ type: "Polygon", coordinates: [[[15.7, 50.72], [15.78, 50.71], [15.75, 50.76], [15.7, 50.72]]] }),
    ).toEqual([[50.71, 15.7], [50.76, 15.78]]);
  });
});
