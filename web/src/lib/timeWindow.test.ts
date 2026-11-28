import { defaultWindow, filterWindow, fromInputValue, toInputValue, validateWindow } from "./timeWindow";

describe("input conversion (inputs are UTC, minute precision)", () => {
  it("converts ISO to a datetime-local value and back", () => {
    expect(toInputValue("2026-03-01T06:00:00+00:00")).toBe("2026-03-01T06:00");
    expect(toInputValue("2026-03-01T08:30:00+02:00")).toBe("2026-03-01T06:30");
    expect(fromInputValue("2026-03-01T06:00")).toBe("2026-03-01T06:00:00Z");
  });
});

describe("defaultWindow", () => {
  const now = new Date("2026-11-28T10:00:30Z");

  it("uses the session interval for a closed session", () => {
    expect(defaultWindow({ startedAt: "2026-03-01T00:00:00+00:00", endedAt: "2026-03-02T00:00:00+00:00" }, now)).toEqual({
      from: "2026-03-01T00:00:00Z",
      to: "2026-03-02T00:00:00Z",
    });
  });

  it("rounds outward to whole minutes so no reading of the session is cut off", () => {
    expect(defaultWindow({ startedAt: "2026-03-01T00:00:45+00:00", endedAt: "2026-03-01T01:00:10+00:00" }, now)).toEqual({
      from: "2026-03-01T00:00:00Z",
      to: "2026-03-01T01:01:00Z",
    });
  });

  it("ends at the next minute after now for an open session", () => {
    expect(defaultWindow({ startedAt: "2026-11-28T00:00:00+00:00", endedAt: null }, now)).toEqual({
      from: "2026-11-28T00:00:00Z",
      to: "2026-11-28T10:01:00Z",
    });
  });
});

describe("validateWindow", () => {
  it("requires from < to", () => {
    expect(validateWindow({ from: "2026-03-01T06:00:00Z", to: "2026-03-01T12:00:00Z" })).toBeNull();
    expect(validateWindow({ from: "2026-03-01T06:00:00Z", to: "2026-03-01T06:00:00Z" })).toMatch(/earlier/);
    expect(validateWindow({ from: "2026-03-01T07:00:00Z", to: "2026-03-01T06:00:00Z" })).toMatch(/earlier/);
  });

  it("requires both bounds", () => {
    expect(validateWindow({ from: "", to: "2026-03-01T06:00:00Z" })).toMatch(/required/);
  });
});

describe("filterWindow", () => {
  it("keeps from and drops to ([from, to))", () => {
    const readings = ["05:55", "06:00", "11:55", "12:00"].map((t, i) => ({ sequence: i, observedAt: `2026-03-01T${t}:00+00:00` }));

    const kept = filterWindow(readings, { from: "2026-03-01T06:00:00Z", to: "2026-03-01T12:00:00Z" });

    expect(kept.map((r) => r.sequence)).toEqual([1, 2]);
  });
});
