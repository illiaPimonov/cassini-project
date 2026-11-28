import { render, screen } from "@testing-library/react";
import { EventPageView } from "./EventPageView";
import { ApiError } from "@/lib/api";
import { getEvent, getObservation } from "@/lib/eventsApi";
import { eventCard, observation, summary } from "@/test/eventsFixtures";

vi.mock("@/lib/eventsApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/eventsApi")>()),
  getEvent: vi.fn(),
  getObservation: vi.fn(),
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

  it("says when the event does not exist", async () => {
    vi.mocked(getEvent).mockRejectedValue(new ApiError(404, "Event e9 not found."));

    render(<EventPageView id="e9" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Event e9 not found.");
  });
});
