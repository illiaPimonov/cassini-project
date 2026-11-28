import { rectangleFromCorners, toBboxParam } from "./bbox";

describe("toBboxParam", () => {
  it("formats west,south,east,north", () => {
    expect(toBboxParam({ west: 22.1, south: 44.3, east: 40.25, north: 52.4 })).toBe("22.1,44.3,40.25,52.4");
  });

  it("clamps to the WGS84 range when the map is zoomed far out", () => {
    expect(toBboxParam({ west: -250, south: -95, east: 300, north: 120 })).toBe("-180,-90,180,90");
  });

  it("rounds to 6 decimals", () => {
    expect(toBboxParam({ west: 30.1234567, south: 50.0000001, east: 31, north: 51 })).toBe("30.123457,50,31,51");
  });
});

describe("rectangleFromCorners", () => {
  it("returns [west, south, east, north] regardless of click order", () => {
    expect(rectangleFromCorners({ lat: 51, lng: 31 }, { lat: 50, lng: 30 })).toEqual([30, 50, 31, 51]);
    expect(rectangleFromCorners({ lat: 50, lng: 31 }, { lat: 51, lng: 30 })).toEqual([30, 50, 31, 51]);
  });

  it("returns null for a degenerate rectangle", () => {
    expect(rectangleFromCorners({ lat: 50, lng: 30 }, { lat: 50, lng: 31 })).toBeNull();
    expect(rectangleFromCorners({ lat: 50, lng: 30 }, { lat: 51, lng: 30 })).toBeNull();
  });
});
