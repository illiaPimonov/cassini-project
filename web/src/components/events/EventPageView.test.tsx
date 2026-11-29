import { render, screen } from "@testing-library/react";
import { EventPageView } from "./EventPageView";
import { ApiError, getZone } from "@/lib/api";
import type { ZoneMiniMapProps } from "../ZoneMiniMap";
import { detail } from "@/test/fixtures";
import { getEvent, getObservation } from "@/lib/eventsApi";
import { eventCard, observation, summary } from "@/test/eventsFixtures";

vi.mock("@/lib/eventsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/eventsApi")>()),
  getEvent: vi.fn(),
  getObservation: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getZone: vi.fn(),
}));

// Leaflet does not run in jsdom: the mini-map is a stub that shows the polygon it got.
vi.mock("../ZoneMiniMapLazy", () => ({
  ZoneMiniMapLazy: (props: ZoneMiniMapProps) => (
    <div data-testid="mini-map" data-zone={props.zoneId} data-coords={JSON.stringify(props.geometry.coordinates)} />
  ),
}));

afterEach(() => vi.resetAllMocks());

describe("EventPageView", () => {
  it("loads the event and the details of every linked observation", async () => {
    vi.mocked(getEvent).mockResolvedValue(
      eventCard("e1", { title: "Water test", observations: [summary("o1", { eventId: "e1" }), summary("o2", { eventId: "e1" })] }),
    );
    vi.mocked(getObservation).mockImplementation(async (id) => observation(id, { eventId: "e1" }));

    render(<EventPageView id="e1" />);

    expect(await screen.findByRole("heading", { name: "Water test" })).toBeInTheDocument();
    expect(await screen.findAllByRole("region", { name: "Acoustic features" })).toHaveLength(2);
    expect(vi.mocked(getObservation).mock.calls.map((c) => c[0])).toEqual(["o1", "o2"]);
  });

  it("shows the zone polygon of the incident on a mini-map", async () => {
    const zone = { id: "z1", href: "/zones/z1", kind: "snow", status: "pending", hypothesis: "h", isDemo: false, version: 1 };
    vi.mocked(getEvent).mockResolvedValue(eventCard("e1", { title: "Incident 1a2b3c4d", zone }));
    vi.mocked(getZone).mockResolvedValue(detail("z1"));

    render(<EventPageView id="e1" />);

    const map = await screen.findByTestId("mini-map");
    expect(map).toHaveAttribute("data-zone", "z1");
    expect(JSON.parse(map.getAttribute("data-coords")!)).toEqual(detail("z1").geometry.coordinates);
    expect(screen.getByRole("region", { name: "Zone map" })).toContainElement(map);
    expect(vi.mocked(getZone)).toHaveBeenCalledWith("z1", expect.any(AbortSignal));
  });

  it("shows the before and after previews of the incident zone", async () => {
    const zone = { id: "z1", href: "/zones/z1", kind: "water", status: "pending", hypothesis: "h", isDemo: false, version: 1 };
    vi.mocked(getEvent).mockResolvedValue(eventCard("e1", { title: "Incident 1a2b3c4d", zone }));
    vi.mocked(getZone).mockResolvedValue(
      detail("z1", {
        provenance: {
          source: "earth-search", sceneIds: ["S2B_A", "S2B_A_SIMULATED"], dates: ["2025-06-09T08:47:34Z", "2025-06-09T08:47:34Z"],
          synthetic: true, sourceSceneId: "S2B_A",
          previews: { before: "/demo/sentinel2/crimea-04/before.png", after: "/demo/sentinel2/crimea-04/after.png" },
        },
      }),
    );

    render(<EventPageView id="e1" />);

    const previews = await screen.findByRole("region", { name: "Before and after" });
    expect(previews.querySelectorAll("img")).toHaveLength(2);
  });

  it("has no mini-map for an incident without a zone", async () => {
    vi.mocked(getEvent).mockResolvedValue(eventCard("e2", { title: "Field test" }));

    render(<EventPageView id="e2" />);

    await screen.findByRole("heading", { name: "Field test" });
    expect(screen.queryByTestId("mini-map")).not.toBeInTheDocument();
    expect(vi.mocked(getZone)).not.toHaveBeenCalled();
  });

  it("says when the event does not exist", async () => {
    vi.mocked(getEvent).mockRejectedValue(new ApiError(404, "Event e9 not found."));

    render(<EventPageView id="e9" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Event e9 not found.");
  });
});
