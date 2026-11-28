import { computeAggregates, formatValue } from "./aggregates";

const r = (value: number) => ({ value });

describe("computeAggregates", () => {
  it("returns min, max, avg and count", () => {
    expect(computeAggregates([r(40), r(45.5), r(41), r(43.5)])).toEqual({ count: 4, min: 40, max: 45.5, avg: 42.5 });
  });

  it("handles a single reading", () => {
    expect(computeAggregates([r(-3)])).toEqual({ count: 1, min: -3, max: -3, avg: -3 });
  });

  it("returns null for an empty selection", () => {
    expect(computeAggregates([])).toBeNull();
  });

  it("does not lose precision on long series", () => {
    const values = Array.from({ length: 280 }, (_, i) => r(40 + (i % 10) / 10)) // 28 full cycles;
    expect(computeAggregates(values)!.avg).toBeCloseTo(40.45, 10);
  });
});

describe("formatValue", () => {
  it("shows two decimals", () => {
    expect(formatValue(42.5)).toBe("42.50");
    expect(formatValue(1 / 3)).toBe("0.33");
  });
});
