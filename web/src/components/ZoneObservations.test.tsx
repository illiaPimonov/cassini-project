import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ZoneObservations } from "./ZoneObservations";
import { ApiError, getZoneObservations, type ZoneObservation } from "@/lib/api";
import { getObservation } from "@/lib/eventsApi";
import { observation } from "@/test/eventsFixtures";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getZoneObservations: vi.fn(),
}));
vi.mock("@/lib/eventsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/eventsApi")>()),
  getObservation: vi.fn(),
}));

const listMock = vi.mocked(getZoneObservations);
const detailMock = vi.mocked(getObservation);

const row = (id: string, soundType: string, simulated = true): ZoneObservation => ({
  id,
  soundType,
  simulated,
  observedAt: "2026-11-28T10:03:20+00:00",
  sourceSystem: "cassini-mock",
});

const region = () => screen.getByRole("region", { name: "Acoustic observations" });

beforeEach(() => {
  listMock.mockReset();
  detailMock.mockReset();
  detailMock.mockImplementation((id) => Promise.resolve(observation(id)));
});

describe("ZoneObservations", () => {
  it("lists the zone's observations with the simulation badge and opens the first one", async () => {
    listMock.mockResolvedValue([row("o1", "acoustic"), row("o2", "acoustic", false)]);
    render(<ZoneObservations zoneId="z1" />);

    const items = await within(region()).findAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("synthetic");
    expect(items[0]).toHaveTextContent("cassini-mock");
    expect(items[1]).not.toHaveTextContent("synthetic");
    expect(listMock).toHaveBeenCalledWith("z1", expect.any(AbortSignal));

    const details = await screen.findByRole("region", { name: "Observation details" });
    expect(await within(details).findByTestId("analysis-peakContrast")).toHaveTextContent("170");
    expect(details.querySelector('[data-observation-id="o1"]')).not.toBeNull();
  });

  it("switches the details to the observation the user picks", async () => {
    listMock.mockResolvedValue([row("o1", "first"), row("o2", "second")]);
    render(<ZoneObservations zoneId="z1" />);

    await userEvent.click(await screen.findByRole("button", { name: /second/ }));

    const details = screen.getByRole("region", { name: "Observation details" });
    await within(details).findByTestId("analysis-status");
    expect(details.querySelector('[data-observation-id="o2"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: /second/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows the empty state and no details when the zone has no observations", async () => {
    listMock.mockResolvedValue([]);
    render(<ZoneObservations zoneId="z1" />);

    expect(await screen.findByText("No acoustic observations.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Observation details" })).not.toBeInTheDocument();
    expect(detailMock).not.toHaveBeenCalled();
  });

  it("shows the request error", async () => {
    listMock.mockRejectedValue(new ApiError(503, "Test error"));
    render(<ZoneObservations zoneId="z1" />);

    expect(await within(region()).findByRole("alert")).toHaveTextContent("Test error");
  });

  it("ignores a late response for the previous zone", async () => {
    let resolveOld!: (rows: ZoneObservation[]) => void;
    listMock.mockImplementation((id) =>
      id === "z1" ? new Promise((resolve) => { resolveOld = resolve; }) : Promise.resolve([]),
    );
    const { rerender } = render(<ZoneObservations zoneId="z1" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading observations…");

    rerender(<ZoneObservations zoneId="z2" />);
    await screen.findByText("No acoustic observations.");
    await act(async () => resolveOld([row("old", "Late row")]));

    expect(screen.getByText("No acoustic observations.")).toBeInTheDocument();
    expect(screen.queryByText("Late row")).not.toBeInTheDocument();
  });
});
