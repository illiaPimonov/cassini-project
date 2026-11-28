// @vitest-environment node
import { proxyToApi } from "./proxy";

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("proxyToApi", () => {
  it("forwards GET with path and query to the API and streams the response back", async () => {
    fetchMock.mockResolvedValue(
      new Response('{"type":"FeatureCollection"}', { status: 200, headers: { "content-type": "application/geo+json" } }),
    );
    const controller = new AbortController();
    const req = new Request("http://web:3000/api/zones?bbox=1,2,3,4&sort=newest", { signal: controller.signal });

    const res = await proxyToApi(req, ["zones"], "http://api:8080/");

    const [target, init] = fetchMock.mock.calls[0];
    expect(String(target)).toBe("http://api:8080/zones?bbox=1,2,3,4&sort=newest");
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/geo+json");
    expect(await res.text()).toBe('{"type":"FeatureCollection"}');
  });

  it("forwards POST bodies, preserves error statuses and prefixes Location with /api", async () => {
    fetchMock.mockResolvedValue(
      new Response('{"status":409}', {
        status: 409,
        headers: { "content-type": "application/problem+json", location: "/zones/z1" },
      }),
    );
    const req = new Request("http://web:3000/api/zones/z1/reviews", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"decision":"confirmed"}',
    });

    const res = await proxyToApi(req, ["zones", "z1", "reviews"], "http://api:8080");

    const [target, init] = fetchMock.mock.calls[0];
    expect(String(target)).toBe("http://api:8080/zones/z1/reviews");
    expect(init.method).toBe("POST");
    expect(new TextDecoder().decode(init.body)).toBe('{"decision":"confirmed"}');
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(res.status).toBe(409);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    expect(res.headers.get("location")).toBe("/api/zones/z1");
  });

  it("returns 502 problem details when the API is unreachable", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const res = await proxyToApi(new Request("http://web:3000/api/zones"), ["zones"], "http://api:8080");

    expect(res.status).toBe(502);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    expect((await res.json()).detail).toMatch(/API is unavailable/);
  });

  it("rejects dot segments so a path cannot escape the API base", async () => {
    const res = await proxyToApi(new Request("http://web:3000/api/x"), ["..", "health", "ready"], "http://api:8080/base");

    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [["ingest", "messages"], "POST"],
    [["ingest", "messages"], "GET"],
    [["ingest"], "POST"],
    [["Ingest", "messages"], "POST"],
    [["INGEST", "messages"], "PUT"],
    [["", "ingest", "messages"], "POST"],
  ])("never forwards the collector-only route /%s (%s)", async (path, method) => {
    const req = new Request(`http://web:3000/api/${path.join("/")}`, {
      method,
      body: method === "GET" ? undefined : "{}",
      headers: { "content-type": "application/json" },
    });

    const res = await proxyToApi(req, path, "http://api:8080");

    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still forwards observations and events", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));

    await proxyToApi(new Request("http://web:3000/api/observations?unlinked=true"), ["observations"], "http://api:8080");
    await proxyToApi(new Request("http://web:3000/api/events/e1/observations/o1", { method: "PUT" }),
      ["events", "e1", "observations", "o1"], "http://api:8080");

    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
      "http://api:8080/observations?unlinked=true",
      "http://api:8080/events/e1/observations/o1",
    ]);
  });

  it("percent-encodes other path segments", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));

    await proxyToApi(new Request("http://web:3000/api/x"), ["zones", "a b?c"], "http://api:8080");

    expect(String(fetchMock.mock.calls[0][0])).toBe("http://api:8080/zones/a%20b%3Fc");
  });
});
