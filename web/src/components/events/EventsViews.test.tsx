import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ObservationDetails } from "./ObservationDetails";
import { ObservationList } from "./ObservationList";
import { EventCardView } from "./EventCardView";
import { CreateEventForm } from "./CreateEventForm";
import { eventCard, observation, summary } from "@/test/eventsFixtures";

describe("ObservationDetails", () => {
  it("shows provenance, interval, acoustic features and impulses", () => {
    render(<ObservationDetails observation={observation("o1")} />);

    const origin = screen.getByRole("region", { name: "Origin" });
    expect(within(origin).getByText("synthetic")).toHaveClass("badge-synthetic");
    expect(origin).toHaveTextContent("v2");
    expect(origin).toHaveTextContent("decoded");
    expect(origin).toHaveTextContent("cassini-mock");
    expect(screen.getByTestId("interval")).toHaveTextContent("2026-11-28 10:03 UTC – 2026-11-28 10:04 UTC (60 s)");

    const features = screen.getByRole("region", { name: "Acoustic features" });
    expect(within(features).getByTestId("feature-peakLevel")).toHaveTextContent("200");
    expect(within(features).getByTestId("feature-widthLeftMs")).toHaveTextContent("—"); // not available
    expect(within(features).getByTestId("feature-impulseTypeName")).toHaveTextContent("dual");

    const rows = within(screen.getByRole("table", { name: "Impulses" })).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("1600");
    expect(rows[1]).toHaveTextContent("> 1024");
    expect(document.querySelector("audio")).toBeNull(); // no recordings, no player
  });

  it("marks real packets and explains a decode error", () => {
    const o = observation("o2");
    o.rawMessage = { ...o.rawMessage, simulated: false, decodeStatus: "failed", decodeError: "bad length" };

    render(<ObservationDetails observation={o} />);

    expect(screen.getByText("real")).toHaveClass("badge-real");
    expect(screen.getByRole("region", { name: "Origin" })).toHaveTextContent("bad length");
  });

  it("says when an observation has no acoustic part", () => {
    render(<ObservationDetails observation={observation("o3", { acoustic: null, impulses: [], sensorTypeName: "gnss" })} />);

    expect(screen.getByText("No acoustic features in this payload.")).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Impulses" })).toBeNull();
  });
});

describe("ObservationList", () => {
  it("lists observations with origin badge and No event for unlinked ones", async () => {
    const onSelect = vi.fn();
    render(
      <ObservationList
        items={[summary("o1"), summary("o2", { eventId: "e1", simulated: false })]}
        eventTitles={{ e1: "Field test 1" }}
        selectedId="o2"
        onSelect={onSelect}
      />,
    );

    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("No event");
    expect(rows[0]).toHaveTextContent("synthetic");
    expect(rows[1]).toHaveTextContent("Field test 1");
    expect(rows[1]).toHaveTextContent("real");
    expect(within(rows[1]).getByRole("button")).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(within(rows[0]).getByRole("button"));
    expect(onSelect).toHaveBeenCalledWith("o1");
  });

  it("says when there is nothing to show", () => {
    render(<ObservationList items={[]} eventTitles={{}} selectedId={null} onSelect={() => {}} />);

    expect(screen.getByText("No observations")).toBeInTheDocument();
  });
});

describe("EventCardView", () => {
  it("shows the event, its zone and the details of each observation", () => {
    const card = eventCard("e1", {
      title: "Water test",
      note: "synthetic run",
      zone: { id: "z1", href: "/zones/z1", kind: "water", status: "pending", hypothesis: "Demo water", isDemo: true, version: 1 },
      observations: [summary("o1", { eventId: "e1" })],
    });

    render(<EventCardView card={card} details={{ o1: observation("o1", { eventId: "e1" }) }} />);

    expect(screen.getByRole("heading", { name: "Water test" })).toBeInTheDocument();
    const zone = screen.getByRole("region", { name: "Zone" });
    expect(zone).toHaveTextContent("Water surface change");
    expect(zone).toHaveTextContent("demo");
    expect(screen.getAllByRole("region", { name: "Acoustic features" })).toHaveLength(1);
  });

  it("shows No zone and an empty measurement list", () => {
    render(<EventCardView card={eventCard("e2")} details={{}} />);

    expect(screen.getByRole("region", { name: "Zone" })).toHaveTextContent("No zone");
    expect(screen.getByText("No observations linked yet.")).toBeInTheDocument();
  });
});

describe("CreateEventForm", () => {
  const zones = [{ id: "z1", label: "Water surface change (demo)" }];

  it("submits title, UTC time, optional zone and note", async () => {
    const onCreate = vi.fn().mockResolvedValue(undefined);
    render(<CreateEventForm zones={zones} onCreate={onCreate} />);

    await userEvent.type(screen.getByLabelText("Title"), "Water test");
    await userEvent.clear(screen.getByLabelText("Occurred at (UTC)"));
    await userEvent.type(screen.getByLabelText("Occurred at (UTC)"), "2026-11-28T10:00");
    await userEvent.selectOptions(screen.getByLabelText("Zone"), "z1");
    await userEvent.type(screen.getByLabelText("Note"), "synthetic run");
    await userEvent.click(screen.getByRole("button", { name: "Create event" }));

    expect(onCreate).toHaveBeenCalledWith({ title: "Water test", occurredAt: "2026-11-28T10:00:00Z", zoneId: "z1", note: "synthetic run" });
  });

  it("sends no zone when none is chosen and shows a save error", async () => {
    const onCreate = vi.fn().mockRejectedValue(new Error("title is required"));
    render(<CreateEventForm zones={zones} onCreate={onCreate} />);

    await userEvent.type(screen.getByLabelText("Title"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Create event" }));

    expect(onCreate.mock.calls[0][0].zoneId).toBeNull();
    expect(await screen.findByRole("alert")).toHaveTextContent("title is required");
  });
});
