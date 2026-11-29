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

  it("shows the external analysis with its version, status and labelled features", () => {
    render(<ObservationDetails observation={observation("o1")} />);

    const analysis = screen.getByRole("region", { name: "Analysis" });
    expect(within(analysis).getByTestId("analysis-version")).toHaveTextContent("1");
    expect(within(analysis).getByTestId("analysis-status")).toHaveTextContent("ok");
    expect(within(analysis).getByTestId("analysis-peakContrast")).toHaveTextContent(/^170$/);
    expect(within(analysis).getByTestId("analysis-peakPositionRatio")).toHaveTextContent(/^0\.267$/);
    expect(within(analysis).getByTestId("analysis-widthAsymmetryMs")).toHaveTextContent(/^—$/); // unknown, not 0
    expect(within(analysis).getByTestId("analysis-impulseCount")).toHaveTextContent(/^2$/);
    expect(within(analysis).getByTestId("analysis-meanImpulseLevel")).toHaveTextContent(/^200$/);
    expect(within(analysis).getByTestId("analysis-impulseTimeSpanMs")).toHaveTextContent(/^30400 ms$/);
    expect(within(analysis).getByTestId("analysis-meanDominantFreqHz")).toHaveTextContent(/^1000 Hz$/);
    expect(analysis).toHaveTextContent("Peak contrast (level codes)");
    expect(analysis).toHaveTextContent("Mean dominant frequency");
    // Levels are uncalibrated codes: units only for ms and Hz.
    expect(analysis.textContent).not.toMatch(/dB|Pa\b/);
  });

  it("shows No analysis for observations stored before the analyzer", () => {
    render(<ObservationDetails observation={observation("o1", { analysis: null })} />);

    expect(screen.getByRole("region", { name: "Analysis" })).toHaveTextContent("No analysis");
  });

  it("shows a failed analysis apart from the decode status", () => {
    const o = observation("o1", {
      analysis: { analyzerVersion: 2, status: "failed", errorCode: "invalid_input", features: null,
                  decoderVersion: "mvp-kineis-v2/1", updatedAt: "2026-11-28T10:05:01+00:00" },
    });

    render(<ObservationDetails observation={o} />);

    const analysis = screen.getByRole("region", { name: "Analysis" });
    expect(within(analysis).getByTestId("analysis-status")).toHaveTextContent("failed: invalid_input");
    expect(within(analysis).queryByTestId("analysis-peakContrast")).toBeNull();
    expect(screen.getByRole("region", { name: "Origin" })).toHaveTextContent("decoded");
  });

  it("marks a stale analysis computed from an older decoding", () => {
    const o = observation("o1");
    o.decoderVersion = "mvp-kineis-v2/2";
    o.analysis = { ...o.analysis!, status: "stale" };

    render(<ObservationDetails observation={o} />);

    const analysis = screen.getByRole("region", { name: "Analysis" });
    expect(within(analysis).getByTestId("analysis-status")).toHaveTextContent("stale");
    expect(analysis).toHaveTextContent("older decoding (mvp-kineis-v2/1)");
    expect(within(analysis).getByTestId("analysis-peakContrast")).toHaveTextContent("170");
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
  it("lists observations with origin badge and No incident for unlinked ones", async () => {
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
    expect(rows[0]).toHaveTextContent("No incident");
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
    expect(within(zone).getByRole("link", { name: "Show zone on map" })).toHaveAttribute("href", "/?zone=z1");
    expect(screen.getAllByRole("region", { name: "Acoustic features" })).toHaveLength(1);
    const acoustic = screen.getByRole("region", { name: "Acoustic" });
    expect(within(acoustic).getByRole("heading", { name: "Acoustic (1)" })).toBeInTheDocument();
    expect(acoustic.querySelectorAll("[data-observation-id]")).toHaveLength(1);
  });

  it("shows No zone and an empty measurement list", () => {
    render(<EventCardView card={eventCard("e2")} details={{}} />);

    expect(screen.getByRole("region", { name: "Zone" })).toHaveTextContent("No zone");
    expect(screen.getByText("No acoustic observations from the dispatched sensors yet.")).toBeInTheDocument();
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
    await userEvent.click(screen.getByRole("button", { name: "Create incident" }));

    expect(onCreate).toHaveBeenCalledWith({ title: "Water test", occurredAt: "2026-11-28T10:00:00Z", zoneId: "z1", note: "synthetic run" });
  });

  it("sends no zone when none is chosen and shows a save error", async () => {
    const onCreate = vi.fn().mockRejectedValue(new Error("title is required"));
    render(<CreateEventForm zones={zones} onCreate={onCreate} />);

    await userEvent.type(screen.getByLabelText("Title"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Create incident" }));

    expect(onCreate.mock.calls[0][0].zoneId).toBeNull();
    expect(await screen.findByRole("alert")).toHaveTextContent("title is required");
  });
});
