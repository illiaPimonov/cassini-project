import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EventsExplorer } from "./EventsExplorer";
import { fetchZones, VersionConflictError } from "@/lib/api";
import { createEvent, getObservation, linkObservation, listEvents, listObservations } from "@/lib/eventsApi";
import { eventCard, observation, summary } from "@/test/eventsFixtures";
import { feature } from "@/test/fixtures";

vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), fetchZones: vi.fn() }));
vi.mock("@/lib/eventsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/eventsApi")>()),
  listObservations: vi.fn(),
  listEvents: vi.fn(),
  getObservation: vi.fn(),
  createEvent: vi.fn(),
  linkObservation: vi.fn(),
}));

const listObs = vi.mocked(listObservations);
const getObs = vi.mocked(getObservation);
const link = vi.mocked(linkObservation);
const events = vi.mocked(listEvents);
const create = vi.mocked(createEvent);

const EVENT = { id: "e1", href: "/events/e1", title: "Field test 1", occurredAt: "2026-11-28T10:00:00+00:00", zoneId: null, createdAt: "", observationCount: 0, zoneKind: null };

beforeEach(() => {
  vi.mocked(fetchZones).mockResolvedValue({ type: "FeatureCollection", truncated: false, features: [feature("z1", { kind: "water", isDemo: true })] });
  events.mockResolvedValue([EVENT]);
  listObs.mockResolvedValue({ items: [summary("o1"), summary("o2", { eventId: "e1" })], nextCursor: null });
  getObs.mockImplementation(async (id) => observation(id));
});
afterEach(() => vi.resetAllMocks());

describe("EventsExplorer", () => {
  it("lists the incidents with number, time, zone kind and observation count", async () => {
    events.mockResolvedValue([
      { ...EVENT, id: "e7", title: "Incident 1a2b3c4d", occurredAt: "2025-04-27T10:16:33+00:00", zoneId: "z1", zoneKind: "water", observationCount: 3 },
    ]);
    render(<EventsExplorer />);

    const list = await screen.findByRole("list", { name: "Incidents" });
    const row = within(list).getByRole("listitem");
    expect(within(row).getByRole("link", { name: "Incident 1a2b3c4d" })).toHaveAttribute("href", "/incidents/e7");
    expect(row).toHaveTextContent("2025-04-27 10:16 UTC");
    expect(row).toHaveTextContent("Water");
    expect(row).toHaveTextContent("3 observations");
  });

  it("lists observations, with No incident for unlinked ones, and filters them", async () => {
    render(<EventsExplorer />);

    const list = await screen.findByRole("list", { name: "Observations" });
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("No incident");
    expect(within(list).getAllByRole("listitem")[1]).toHaveTextContent("Field test 1");
    expect(listObs).toHaveBeenLastCalledWith({}, expect.any(AbortSignal));

    await userEvent.selectOptions(screen.getByLabelText("Show"), "unlinked");
    await waitFor(() => expect(listObs).toHaveBeenLastCalledWith({ unlinked: true }, expect.any(AbortSignal)));
    await userEvent.selectOptions(screen.getByLabelText("Show"), "synthetic");
    await waitFor(() => expect(listObs).toHaveBeenLastCalledWith({ simulated: true }, expect.any(AbortSignal)));
  });

  it("cancels the previous list request when the filter changes", async () => {
    listObs.mockImplementationOnce(() => new Promise(() => {})); // still running when the filter changes
    render(<EventsExplorer />);
    await waitFor(() => expect(listObs).toHaveBeenCalledTimes(1));
    const firstSignal = listObs.mock.calls[0][1]!;

    await userEvent.selectOptions(screen.getByLabelText("Show"), "real");

    expect(firstSignal.aborted).toBe(true);
    expect(await screen.findByRole("list", { name: "Observations" })).toBeInTheDocument();
  });

  it("opens an observation and assigns it to an incident", async () => {
    link.mockResolvedValue({ eventId: "e1", observationId: "o1", changed: true });
    render(<EventsExplorer />);

    await userEvent.click(within(await screen.findByRole("list", { name: "Observations" })).getAllByRole("button")[0]);
    const panel = await screen.findByRole("region", { name: "Selected observation" });
    expect(within(panel).getByText("No incident")).toBeInTheDocument();
    expect(within(panel).getByRole("region", { name: "Acoustic features" })).toBeInTheDocument();

    getObs.mockResolvedValue(observation("o1", { eventId: "e1" }));
    await userEvent.selectOptions(within(panel).getByLabelText("Incident"), "e1");
    await userEvent.click(within(panel).getByRole("button", { name: "Assign to incident" }));

    expect(link).toHaveBeenCalledWith("e1", "o1");
    expect(await within(panel).findByRole("link", { name: "Field test 1" })).toHaveAttribute("href", "/incidents/e1");
  });

  it("shows a conflict and re-reads the observation when it was linked elsewhere", async () => {
    events.mockResolvedValue([EVENT, { ...EVENT, id: "e2", href: "/events/e2", title: "Other test" }]);
    link.mockRejectedValue(new VersionConflictError("Observation o1 is already linked to event e2.", undefined));
    render(<EventsExplorer />);

    await userEvent.click(within(await screen.findByRole("list", { name: "Observations" })).getAllByRole("button")[0]);
    const panel = await screen.findByRole("region", { name: "Selected observation" });
    getObs.mockResolvedValue(observation("o1", { eventId: "e2" }));
    await userEvent.selectOptions(within(panel).getByLabelText("Incident"), "e1");
    await userEvent.click(within(panel).getByRole("button", { name: "Assign to incident" }));

    expect(await within(panel).findByRole("alert")).toHaveTextContent("already linked to event e2");
    expect(await within(panel).findByRole("link", { name: "Other test" })).toBeInTheDocument();
    expect(getObs).toHaveBeenCalledTimes(2);
  });

  it("creates an incident for a zone and offers it for assigning", async () => {
    create.mockResolvedValue(eventCard("e9", { title: "Water test" }));
    render(<EventsExplorer />);
    await screen.findByRole("list", { name: "Observations" });

    events.mockResolvedValue([{ ...EVENT, id: "e9", href: "/events/e9", title: "Water test" }, EVENT]);
    const form = screen.getByRole("form", { name: "New incident" });
    await userEvent.type(within(form).getByLabelText("Title"), "Water test");
    await userEvent.selectOptions(within(form).getByLabelText("Zone"), "z1");
    await userEvent.click(within(form).getByRole("button", { name: "Create incident" }));

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ title: "Water test", zoneId: "z1" }));
    expect(await screen.findByRole("link", { name: "Open Water test" })).toHaveAttribute("href", "/incidents/e9");
  });

  it("shows load errors", async () => {
    listObs.mockRejectedValue(new Error("API is unavailable"));
    render(<EventsExplorer />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load observations: API is unavailable");
  });
});
