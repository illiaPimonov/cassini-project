import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TelemetryExplorer } from "./TelemetryExplorer";
import { ApiError } from "@/lib/api";
import { fetchReadings, listDevices, listSessions, type Reading } from "@/lib/telemetryApi";
import { reading, session } from "@/test/telemetryFixtures";

vi.mock("@/lib/telemetryApi", () => ({ listDevices: vi.fn(), listSessions: vi.fn(), fetchReadings: vi.fn() }));

const devicesMock = vi.mocked(listDevices);
const sessionsMock = vi.mocked(listSessions);
const readingsMock = vi.mocked(fetchReadings);

beforeEach(() => {
  devicesMock.mockReset();
  sessionsMock.mockReset();
  readingsMock.mockReset();
  devicesMock.mockResolvedValue([{ id: "d1", label: "Virtual humidity sensor (demo)", sensorType: "humidity", unit: "%" }]);
  sessionsMock.mockResolvedValue([session(), session({ id: "s2", startedAt: "2026-02-01T00:00:00+00:00", endedAt: null, readingCount: 0 })]);
});

const views = () => [
  screen.getByRole("img", { name: /readings/ }),
  screen.getByRole("table"),
  screen.getByRole("region", { name: "Aggregates" }),
];

describe("TelemetryExplorer", () => {
  it("selects the newest session and loads its whole interval for chart, table and aggregates", async () => {
    readingsMock.mockResolvedValue([reading(1, 0, 40), reading(2, 5, 44)]);

    render(<TelemetryExplorer />);

    await waitFor(() =>
      expect(readingsMock).toHaveBeenCalledWith(
        { sessionId: "s1", window: { from: "2026-03-01T00:00:00Z", to: "2026-03-02T00:00:00Z" } },
        expect.any(AbortSignal),
      ),
    );
    await screen.findByRole("table");
    for (const view of views()) {
      expect(view).toHaveAttribute("data-window-from", "2026-03-01T00:00:00Z");
      expect(view).toHaveAttribute("data-window-to", "2026-03-02T00:00:00Z");
    }
    expect(screen.getByTestId("agg-avg")).toHaveTextContent("42.00 %");
    expect(screen.getByLabelText("Session")).toHaveDisplayValue(/Virtual humidity sensor \(demo\)/);
  });

  it("applies a new window to all three views and aborts the previous request", async () => {
    let first!: AbortSignal;
    readingsMock
      .mockImplementationOnce((_q, signal) => {
        first = signal!;
        return new Promise<Reading[]>(() => {});
      })
      .mockResolvedValueOnce([reading(3, 0, 50)]);
    const user = userEvent.setup();
    render(<TelemetryExplorer />);
    await waitFor(() => expect(readingsMock).toHaveBeenCalledTimes(1));

    await user.clear(screen.getByLabelText("From (UTC)"));
    await user.type(screen.getByLabelText("From (UTC)"), "2026-03-01T06:00");
    await user.clear(screen.getByLabelText("To (UTC)"));
    await user.type(screen.getByLabelText("To (UTC)"), "2026-03-01T07:00");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(first.aborted).toBe(true);
    expect(readingsMock).toHaveBeenLastCalledWith(
      { sessionId: "s1", window: { from: "2026-03-01T06:00:00Z", to: "2026-03-01T07:00:00Z" } },
      expect.any(AbortSignal),
    );
    await screen.findByRole("table");
    for (const view of views()) {
      expect(view).toHaveAttribute("data-window-from", "2026-03-01T06:00:00Z");
      expect(view).toHaveAttribute("data-window-to", "2026-03-01T07:00:00Z");
    }
  });

  it("rejects a window where From is not before To", async () => {
    readingsMock.mockResolvedValue([]);
    const user = userEvent.setup();
    render(<TelemetryExplorer />);
    await waitFor(() => expect(readingsMock).toHaveBeenCalledTimes(1));

    await user.clear(screen.getByLabelText("To (UTC)"));
    await user.type(screen.getByLabelText("To (UTC)"), "2026-03-01T00:00");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(screen.getByRole("alert")).toHaveTextContent("From must be earlier than To.");
    expect(readingsMock).toHaveBeenCalledTimes(1);
  });

  it("shows No measurements in every view for an empty selection", async () => {
    readingsMock.mockResolvedValue([]);

    render(<TelemetryExplorer />);

    await waitFor(() => expect(screen.getAllByText("No measurements")).toHaveLength(3));
  });

  it("switching session resets the window to that session", async () => {
    readingsMock.mockResolvedValue([]);
    const user = userEvent.setup();
    render(<TelemetryExplorer />);
    await waitFor(() => expect(readingsMock).toHaveBeenCalledTimes(1));

    await user.selectOptions(screen.getByLabelText("Session"), "s2");

    await waitFor(() => expect(readingsMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ sessionId: "s2", window: expect.objectContaining({ from: "2026-02-01T00:00:00Z" }) }),
      expect.any(AbortSignal),
    ));
    expect(screen.getByLabelText("From (UTC)")).toHaveValue("2026-02-01T00:00");
  });

  it("tells the user when there are no sessions", async () => {
    sessionsMock.mockResolvedValue([]);

    render(<TelemetryExplorer />);

    expect(await screen.findByText(/No sessions yet/)).toBeInTheDocument();
    expect(readingsMock).not.toHaveBeenCalled();
  });

  it("shows load errors", async () => {
    readingsMock.mockImplementation(() => Promise.reject(new ApiError(0, "Network error: could not reach the server.")));

    render(<TelemetryExplorer />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load readings: Network error");
    const panel = screen.queryByRole("region", { name: "Aggregates" });
    if (panel) expect(within(panel).queryByTestId("agg-min")).not.toBeInTheDocument();
  });
});
