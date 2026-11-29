import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ZoneCard } from "./ZoneCard";
import { ApiError, VersionConflictError, getZone, getZoneObservations, submitReview } from "@/lib/api";
import { detail } from "@/test/fixtures";
import { listEvents } from "@/lib/eventsApi";

vi.mock("@/lib/eventsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/eventsApi")>()),
  listEvents: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getZone: vi.fn(),
  getZoneObservations: vi.fn(),
  submitReview: vi.fn(),
}));

const getZoneMock = vi.mocked(getZone);
const submitMock = vi.mocked(submitReview);

beforeEach(() => {
  getZoneMock.mockReset();
  vi.mocked(getZoneObservations).mockResolvedValue([]);
  vi.mocked(listEvents).mockResolvedValue([]);
  submitMock.mockReset();
});

const demoZone = () =>
  detail("z1", {
    isDemo: true,
    hypothesis: "[DEMO] Synthetic data. Snow cover loss",
    version: 2,
    status: "inconclusive",
    reviews: [{ id: "r1", decision: "inconclusive", note: "cloudy", reviewedAt: "2026-02-01T10:00:00+00:00", zoneVersion: 1 }],
  });

describe("ZoneCard", () => {
  it("shows hypothesis, status, version, demo label and review history", async () => {
    getZoneMock.mockResolvedValue(demoZone());

    render(<ZoneCard zoneId="z1" onChanged={vi.fn()} onClose={vi.fn()} />);

    expect(await screen.findByText("[DEMO] Synthetic data. Snow cover loss")).toBeInTheDocument();
    expect(screen.getByText("Demo")).toBeInTheDocument();
    expect(screen.getByTestId("zone-status")).toHaveTextContent("inconclusive");
    expect(screen.getByTestId("zone-version")).toHaveTextContent("2");
    expect(screen.getByText("2026-01-15 09:00 UTC")).toBeInTheDocument();
    const history = screen.getByRole("list", { name: "Review history" });
    expect(history).toHaveTextContent("v1");
    expect(history).toHaveTextContent("inconclusive");
    expect(history).toHaveTextContent("cloudy");
  });

  it("saves the decision with the loaded version and shows the new status", async () => {
    getZoneMock.mockResolvedValue(demoZone());
    const saved = detail("z1", { version: 3, status: "confirmed" });
    submitMock.mockResolvedValue(saved);
    const onChanged = vi.fn();
    const user = userEvent.setup();
    render(<ZoneCard zoneId="z1" onChanged={onChanged} onClose={vi.fn()} />);
    await screen.findByTestId("zone-status");

    await user.selectOptions(screen.getByLabelText("Decision"), "confirmed");
    await user.type(screen.getByLabelText("Note"), "clear on imagery");
    await user.click(screen.getByRole("button", { name: "Save decision" }));

    expect(submitMock).toHaveBeenCalledWith("z1", { decision: "confirmed", note: "clear on imagery", expectedVersion: 2 });
    await waitFor(() => expect(screen.getByTestId("zone-status")).toHaveTextContent("confirmed"));
    expect(screen.getByTestId("zone-version")).toHaveTextContent("3");
    expect(screen.getByRole("status")).toHaveTextContent("Decision saved");
    expect(onChanged).toHaveBeenCalledWith(saved);
  });

  it("on 409 shows the conflict and reloads the card", async () => {
    getZoneMock
      .mockResolvedValueOnce(demoZone())
      .mockResolvedValueOnce(detail("z1", { version: 3, status: "rejected" }));
    submitMock.mockImplementation(() => Promise.reject(new VersionConflictError("Reload the zone card", 3)));
    const onChanged = vi.fn();
    const user = userEvent.setup();
    render(<ZoneCard zoneId="z1" onChanged={onChanged} onClose={vi.fn()} />);
    await screen.findByTestId("zone-status");

    await user.selectOptions(screen.getByLabelText("Decision"), "confirmed");
    await user.click(screen.getByRole("button", { name: "Save decision" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/changed by another review/i);
    await waitFor(() => expect(screen.getByTestId("zone-version")).toHaveTextContent("3"));
    expect(screen.getByTestId("zone-status")).toHaveTextContent("rejected");
    expect(getZoneMock).toHaveBeenCalledTimes(2);
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ id: "z1" }));
  });

  it("shows other save errors and keeps the form", async () => {
    getZoneMock.mockResolvedValue(demoZone());
    submitMock.mockImplementation(() => Promise.reject(new ApiError(400, "note must be at most 2000 characters.")));
    const user = userEvent.setup();
    render(<ZoneCard zoneId="z1" onChanged={vi.fn()} onClose={vi.fn()} />);
    await screen.findByTestId("zone-status");

    await user.click(screen.getByRole("button", { name: "Save decision" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save: note must be at most 2000 characters.");
    expect(screen.getByRole("button", { name: "Save decision" })).toBeEnabled();
    expect(screen.getByTestId("zone-status")).toHaveTextContent("inconclusive");
  });

  it("shows a load error", async () => {
    getZoneMock.mockImplementation(() => Promise.reject(new ApiError(404, "Zone z1 not found.")));

    render(<ZoneCard zoneId="z1" onChanged={vi.fn()} onClose={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Zone z1 not found.");
  });
});

it("keeps the current zone when a previous request resolves late", async () => {
  let resolveOld!: (zone: ReturnType<typeof detail>) => void;
  getZoneMock.mockImplementation((id) =>
    id === "z1"
      ? new Promise((resolve) => { resolveOld = resolve; })
      : Promise.resolve(detail(id, { hypothesis: "Current zone" })),
  );
  const callbacks = { onChanged: vi.fn(), onClose: vi.fn() };
  const { rerender } = render(<ZoneCard zoneId="z1" {...callbacks} />);
  rerender(<ZoneCard zoneId="z2" {...callbacks} />);
  await screen.findByText("Current zone");

  await act(async () => resolveOld(detail("z1", { hypothesis: "Previous zone" })));

  expect(screen.getByText("Current zone")).toBeInTheDocument();
  expect(screen.queryByText("Previous zone")).not.toBeInTheDocument();
});

it("shows the image provenance and links the zone's incident", async () => {
  getZoneMock.mockResolvedValue(detail("z1", {
    provenance: {
      source: "earth-search", sceneIds: ["S2A_BEFORE", "S2B_AFTER"], dates: ["2025-03-22T10:06:47Z", "2025-04-27T10:16:33Z"],
      synthetic: false, attribution: "Contains modified Copernicus Sentinel data 2025",
    },
  }));
  vi.mocked(listEvents).mockResolvedValue([{
    id: "e1", href: "/events/e1", title: "Incident 1a2b3c4d", occurredAt: "2025-04-27T10:16:33Z", zoneId: "z1",
    createdAt: "2026-11-29T00:00:00Z", observationCount: 1, zoneKind: "snow",
  }]);
  render(<ZoneCard zoneId="z1" onChanged={vi.fn()} onClose={vi.fn()} />);

  expect(await screen.findByTestId("copernicus-attribution")).toHaveTextContent("Contains modified Copernicus Sentinel data 2025");
  expect(screen.getByRole("region", { name: "Image provenance" })).toHaveTextContent("S2B_AFTER");
  expect(await screen.findByRole("link", { name: /Incident 1a2b3c4d/ })).toHaveAttribute("href", "/incidents/e1");
});

it("has no provenance section for a hand-drawn zone", async () => {
  getZoneMock.mockResolvedValue(detail("z1"));
  render(<ZoneCard zoneId="z1" onChanged={vi.fn()} onClose={vi.fn()} />);

  await screen.findByTestId("zone-status");
  expect(screen.queryByRole("region", { name: "Image provenance" })).not.toBeInTheDocument();
});
