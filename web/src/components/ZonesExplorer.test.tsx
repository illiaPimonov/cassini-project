import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { ZonesExplorer } from "./ZonesExplorer";
import { ApiError, fetchZoneExtent, fetchZones, getZone, submitReview } from "@/lib/api";
import type { ZoneCollection } from "@/lib/types";
import type { Bounds } from "@/lib/bbox";
import type { ZoneMapProps } from "./ZoneMap";
import { detail, feature } from "@/test/fixtures";

const UKRAINE: Bounds = { west: 22, south: 44, east: 40, north: 52.5 };
const KYIV: Bounds = { west: 30, south: 50, east: 31, north: 51 };

let mapProps: ZoneMapProps;

// Leaflet does not run in jsdom: replace the map with a stub that reports initial bounds.
vi.mock("./ZoneMapLazy", () => ({
  ZoneMapLazy: (props: ZoneMapProps) => {
    mapProps = props;
    useEffect(() => props.onBoundsChange(UKRAINE), []); // eslint-disable-line react-hooks/exhaustive-deps
    return <div data-testid="map" data-zones={props.zones.map((z) => z.id).join(",")} />;
  },
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchZones: vi.fn(),
  fetchZoneExtent: vi.fn(),
  getZone: vi.fn(),
  submitReview: vi.fn(),
}));

const fetchMock = vi.mocked(fetchZones);
const extentMock = vi.mocked(fetchZoneExtent);
const getZoneMock = vi.mocked(getZone);
const submitMock = vi.mocked(submitReview);

const collection = (ids: string[], truncated = false): ZoneCollection => ({
  type: "FeatureCollection",
  features: ids.map((id) => feature(id)),
  truncated,
});

beforeEach(() => {
  fetchMock.mockReset();
  extentMock.mockReset();
  extentMock.mockResolvedValue(null);
  getZoneMock.mockReset();
  submitMock.mockReset();
});

describe("ZonesExplorer", () => {
  it("loads zones for the map bounds, newest first by default", async () => {
    fetchMock.mockResolvedValue(collection(["a", "b"]));

    render(<ZonesExplorer />);

    await waitFor(() => expect(screen.getByTestId("map")).toHaveAttribute("data-zones", "a,b"));
    expect(fetchMock).toHaveBeenCalledWith({ bbox: "22,44,40,52.5", sort: "newest", status: undefined }, expect.any(AbortSignal));
    expect(within(screen.getByRole("list", { name: "Zones in view" })).getAllByRole("button")).toHaveLength(2);
  });

  it("aborts the previous request when the map moves and ignores its late response", async () => {
    let resolveFirst!: (c: ZoneCollection) => void;
    fetchMock
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockResolvedValueOnce(collection(["kyiv"]));
    render(<ZonesExplorer />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    act(() => mapProps.onBoundsChange(KYIV));

    await waitFor(() => expect(screen.getByTestId("map")).toHaveAttribute("data-zones", "kyiv"));
    const firstSignal = fetchMock.mock.calls[0][1] as AbortSignal;
    expect(firstSignal.aborted).toBe(true);
    expect(fetchMock.mock.calls[1][0].bbox).toBe("30,50,31,51");

    await act(async () => resolveFirst(collection(["stale"])));
    expect(screen.getByTestId("map")).toHaveAttribute("data-zones", "kyiv");
  });

  it("refetches with the status filter and sort order", async () => {
    fetchMock.mockResolvedValue(collection([]));
    const user = userEvent.setup();
    render(<ZonesExplorer />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    await user.selectOptions(screen.getByLabelText("Status"), "rejected");
    await user.selectOptions(screen.getByLabelText("Sort"), "oldest");

    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith({ bbox: "22,44,40,52.5", sort: "oldest", status: "rejected" }, expect.any(AbortSignal)),
    );
  });

  it("tells the user when the result is truncated", async () => {
    fetchMock.mockResolvedValue(collection(["a"], true));

    render(<ZonesExplorer />);

    expect(await screen.findByText(/showing the first 500 zones/i)).toBeInTheDocument();
  });

  it("shows a load error", async () => {
    fetchMock.mockImplementation(() => Promise.reject(new ApiError(0, "Network error: could not reach the server.")));

    render(<ZonesExplorer />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load zones: Network error: could not reach the server.");
  });

  it("opens the zone card when a zone is selected on the map", async () => {
    fetchMock.mockResolvedValue(collection(["a"]));
    getZoneMock.mockResolvedValue(detail("a", { hypothesis: "Selected zone" }));
    render(<ZonesExplorer />);
    await waitFor(() => expect(screen.getByTestId("map")).toHaveAttribute("data-zones", "a"));

    act(() => mapProps.onSelect("a"));

    expect(await screen.findByText("Selected zone")).toBeInTheDocument();
    expect(mapProps.selectedId).toBe("a");
  });

  it("refreshes the layer after a decision is saved in the card", async () => {
    fetchMock.mockResolvedValue(collection(["a"]));
    getZoneMock.mockResolvedValue(detail("a"));
    submitMock.mockResolvedValue(detail("a", { status: "confirmed", version: 2 }));
    const user = userEvent.setup();
    render(<ZonesExplorer />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    act(() => mapProps.onSelect("a"));
    await screen.findByTestId("zone-status");

    await user.click(screen.getByRole("button", { name: "Save decision" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("draws a rectangle and opens the create form", async () => {
    fetchMock.mockResolvedValue(collection([]));
    const user = userEvent.setup();
    render(<ZonesExplorer />);

    await user.click(screen.getByRole("button", { name: "Draw rectangle" }));
    expect(mapProps.drawMode).toBe(true);
    act(() => mapProps.onRectangleDrawn([30, 50, 31, 51]));

    expect(screen.getByRole("form", { name: "New zone" })).toBeInTheDocument();
    expect(mapProps.drawMode).toBe(false);
    expect(mapProps.draft).toEqual([30, 50, 31, 51]);
  });

  it("focuses the map on the zone given in the URL and opens its card", async () => {
    fetchMock.mockResolvedValue(collection([]));
    getZoneMock.mockResolvedValue({
      ...detail("k1", { hypothesis: "Krkonose snow" }),
      geometry: { type: "Polygon", coordinates: [[[15.7, 50.72], [15.78, 50.71], [15.75, 50.76], [15.7, 50.72]]] },
    });
    render(<ZonesExplorer focusZoneId="k1" />);

    await waitFor(() => expect(mapProps.focus).toEqual([[50.71, 15.7], [50.76, 15.78]]));
    expect(getZoneMock).toHaveBeenCalledWith("k1", expect.any(AbortSignal));
    expect(mapProps.selectedId).toBe("k1");
    expect(await screen.findByText("Krkonose snow")).toBeInTheDocument();
  });

  it("without a zone in the URL and without zones keeps the default view", async () => {
    fetchMock.mockResolvedValue(collection([]));
    render(<ZonesExplorer />);

    await waitFor(() => expect(extentMock).toHaveBeenCalledWith(expect.any(AbortSignal)));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(mapProps.focus ?? null).toBeNull();
  });

  it("without a zone in the URL fits the initial view to the existing zones", async () => {
    fetchMock.mockResolvedValue(collection([]));
    extentMock.mockResolvedValue([[44.4, 32.5], [45.6, 36.2]]);

    render(<ZonesExplorer />);

    await waitFor(() => expect(mapProps.focus).toEqual([[44.4, 32.5], [45.6, 36.2]]));
  });

  it("with a zone in the URL does not fit the view to all zones", async () => {
    fetchMock.mockResolvedValue(collection([]));
    getZoneMock.mockResolvedValue(detail("k1"));
    render(<ZonesExplorer focusZoneId="k1" />);

    await waitFor(() => expect(mapProps.selectedId).toBe("k1"));
    expect(extentMock).not.toHaveBeenCalled();
  });
});
