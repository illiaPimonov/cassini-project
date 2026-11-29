import { render, screen, within } from "@testing-library/react";
import { ZoneEvents } from "./ZoneEvents";
import { listEvents, type EventListItem } from "@/lib/eventsApi";
import { ApiError } from "@/lib/api";

vi.mock("@/lib/eventsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/eventsApi")>()),
  listEvents: vi.fn(),
}));

const listMock = vi.mocked(listEvents);
const item = (id: string, zoneId: string | null, title = `Incident ${id}`): EventListItem => ({
  id, href: `/events/${id}`, title, occurredAt: "2025-04-27T10:16:33Z", zoneId, createdAt: "2026-11-29T00:00:00Z",
  observationCount: 2, zoneKind: zoneId ? "snow" : null,
});

beforeEach(() => {
  listMock.mockReset();
});

describe("ZoneEvents", () => {
  it("links the incident of this zone with its number and observation count", async () => {
    listMock.mockResolvedValue([item("e1", "z1", "Incident 1a2b3c4d"), item("e2", "z2"), item("e3", null)]);
    render(<ZoneEvents zoneId="z1" />);

    const region = screen.getByRole("region", { name: "Incident of the zone" });
    const link = await within(region).findByRole("link", { name: /Incident 1a2b3c4d/ });
    expect(link).toHaveAttribute("href", "/incidents/e1");
    expect(within(region).getAllByRole("link")).toHaveLength(1);
    expect(region).toHaveTextContent("2 acoustic observations");
  });

  it("says when the zone has no incident", async () => {
    listMock.mockResolvedValue([item("e2", "z2")]);
    render(<ZoneEvents zoneId="z1" />);

    expect(await screen.findByText("No incident for this zone.")).toBeInTheDocument();
  });

  it("shows a load error", async () => {
    listMock.mockImplementation(() => Promise.reject(new ApiError(503, "Service down")));
    render(<ZoneEvents zoneId="z1" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Service down");
  });
});
