import { render, screen, within } from "@testing-library/react";
import { AggregatesPanel } from "./AggregatesPanel";
import { ReadingsChart } from "./ReadingsChart";
import { ReadingsTable } from "./ReadingsTable";
import { reading, WINDOW } from "@/test/telemetryFixtures";

const readings = [reading(1, 0, 40), reading(2, 5, 45.5), reading(3, 10, 41)];

describe("AggregatesPanel", () => {
  it("shows min, max, avg and count for the window", () => {
    render(<AggregatesPanel readings={readings} window={WINDOW} unit="%" />);

    const panel = screen.getByRole("region", { name: "Aggregates" });
    expect(within(panel).getByTestId("agg-min")).toHaveTextContent("40.00 %");
    expect(within(panel).getByTestId("agg-max")).toHaveTextContent("45.50 %");
    expect(within(panel).getByTestId("agg-avg")).toHaveTextContent("42.17 %");
    expect(within(panel).getByTestId("agg-count")).toHaveTextContent("3");
    expect(panel).toHaveAttribute("data-window-from", WINDOW.from);
    expect(panel).toHaveAttribute("data-window-to", WINDOW.to);
    expect(panel).toHaveTextContent("2026-03-01 06:00 UTC – 2026-03-01 07:00 UTC");
  });

  it("shows No measurements for an empty selection", () => {
    render(<AggregatesPanel readings={[]} window={WINDOW} unit="%" />);

    expect(screen.getByRole("region", { name: "Aggregates" })).toHaveTextContent("No measurements");
    expect(screen.queryByTestId("agg-min")).not.toBeInTheDocument();
  });
});

describe("ReadingsTable", () => {
  it("lists every reading of the window", () => {
    render(<ReadingsTable readings={readings} window={WINDOW} unit="%" />);

    const table = screen.getByRole("table");
    expect(table).toHaveAttribute("data-window-from", WINDOW.from);
    expect(table).toHaveAttribute("data-window-to", WINDOW.to);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent("2");
    expect(rows[1]).toHaveTextContent("2026-03-01 06:05 UTC");
    expect(rows[1]).toHaveTextContent("45.50");
  });

  it("shows No measurements for an empty selection", () => {
    render(<ReadingsTable readings={[]} window={WINDOW} unit="%" />);

    expect(screen.getByText("No measurements")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});

describe("ReadingsChart", () => {
  it("plots one point per reading across the window", () => {
    render(<ReadingsChart readings={readings} window={WINDOW} unit="%" />);

    const chart = screen.getByRole("img", { name: /3 readings/ });
    expect(chart).toHaveAttribute("data-window-from", WINDOW.from);
    expect(chart).toHaveAttribute("data-window-to", WINDOW.to);
    const points = chart.querySelectorAll("circle[data-sequence]");
    expect(points).toHaveLength(3);
    // x is proportional to the time inside the window: 0, 5 and 10 minutes of 60.
    const xs = Array.from(points).map((p) => Number(p.getAttribute("cx")));
    expect(xs[1] - xs[0]).toBeCloseTo(xs[2] - xs[1], 6);
    expect(xs[0]).toBeLessThan(xs[1]);
  });

  it("shows No measurements for an empty selection", () => {
    render(<ReadingsChart readings={[]} window={WINDOW} unit="%" />);

    expect(screen.getByText("No measurements")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});
