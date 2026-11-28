import { ApiError, VersionConflictError } from "./api";
import {
  createEvent,
  getEvent,
  getObservation,
  linkObservation,
  listEvents,
  listObservations,
  provenanceLabel,
} from "./eventsApi";

const ok = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("events API", () => {
  it("lists observations with filters and cursor, passing the abort signal", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(ok({ items: [], nextCursor: null })));
    const controller = new AbortController();

    await listObservations({}, controller.signal);
    await listObservations({ unlinked: true, simulated: true, cursor: "c 1" });
    await listObservations({ eventId: "e1", limit: 10 });

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "/api/observations",
      "/api/observations?simulated=true&unlinked=true&cursor=c+1",
      "/api/observations?eventId=e1&limit=10",
    ]);
    expect(fetchMock.mock.calls[0][1].signal).toBe(controller.signal);
  });

  it("reads one observation, one event and the event list", async () => {
    fetchMock.mockResolvedValueOnce(ok({ id: "o1" })).mockResolvedValueOnce(ok({ id: "e1" })).mockResolvedValueOnce(ok([]));

    expect(await getObservation("o 1")).toEqual({ id: "o1" });
    expect(await getEvent("e1")).toEqual({ id: "e1" });
    expect(await listEvents()).toEqual([]);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/observations/o%201", "/api/events/e1", "/api/events"]);
  });

  it("creates an event with an optional zone", async () => {
    fetchMock.mockResolvedValue(ok({ id: "e1" }, 201));

    await createEvent({ title: "Run", occurredAt: "2026-11-28T10:00:00Z", zoneId: null, note: "" });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/events");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ title: "Run", occurredAt: "2026-11-28T10:00:00Z", zoneId: null, note: "" });
  });

  it("links with PUT and reports a link to another event as a conflict", async () => {
    fetchMock
      .mockResolvedValueOnce(ok({ eventId: "e1", observationId: "o1", changed: true }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "already linked to event e0" }), { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Event e9 not found." }), { status: 404 }));

    expect(await linkObservation("e1", "o1")).toEqual({ eventId: "e1", observationId: "o1", changed: true });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/events/e1/observations/o1");
    expect(fetchMock.mock.calls[0][1].method).toBe("PUT");
    await expect(linkObservation("e2", "o1")).rejects.toBeInstanceOf(VersionConflictError);
    await expect(linkObservation("e9", "o1")).rejects.toMatchObject({ status: 404, message: "Event e9 not found." });
    expect(ApiError).toBeDefined();
  });

  it("labels the origin of a packet", () => {
    expect(provenanceLabel(true)).toBe("synthetic");
    expect(provenanceLabel(false)).toBe("real");
  });
});
