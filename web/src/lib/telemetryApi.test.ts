import { fetchReadings, listDevices, listSessions } from "./telemetryApi";
import { ApiError } from "./api";

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const reading = (sequence: number) => ({
  sequence,
  observedAt: "2026-03-01T00:00:00+00:00",
  receivedAt: "2026-03-01T00:00:01+00:00",
  value: 40,
  data: {},
});

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("telemetry API", () => {
  it("lists devices and sessions", async () => {
    fetchMock.mockResolvedValueOnce(ok([{ id: "d" }])).mockResolvedValueOnce(ok([{ id: "s" }]));

    expect(await listDevices()).toEqual([{ id: "d" }]);
    expect(await listSessions()).toEqual([{ id: "s" }]);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/devices", "/api/sessions"]);
  });

  it("fetches every page of the window by following nextCursor, with the abort signal", async () => {
    fetchMock
      .mockResolvedValueOnce(ok({ readings: [reading(1), reading(2)], nextCursor: "c1" }))
      .mockResolvedValueOnce(ok({ readings: [reading(3)], nextCursor: null }));
    const controller = new AbortController();

    const readings = await fetchReadings(
      { sessionId: "s1", window: { from: "2026-03-01T06:00:00Z", to: "2026-03-01T12:00:00Z" } },
      controller.signal,
    );

    expect(readings.map((r) => r.sequence)).toEqual([1, 2, 3]);
    const urls = fetchMock.mock.calls.map((c) => c[0]);
    expect(urls[0]).toBe("/api/sessions/s1/readings?from=2026-03-01T06%3A00%3A00Z&to=2026-03-01T12%3A00%3A00Z&limit=1000");
    expect(urls[1]).toBe(`${urls[0]}&cursor=c1`);
    for (const call of fetchMock.mock.calls) expect(call[1].signal).toBe(controller.signal);
  });

  it("surfaces API errors", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ detail: "from must be earlier than to" }), { status: 400 })),
    );

    const error = await fetchReadings({ sessionId: "s1", window: { from: "b", to: "a" } }).catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toBe("from must be earlier than to");
  });
});
