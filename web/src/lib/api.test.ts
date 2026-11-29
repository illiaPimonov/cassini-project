import { ApiError, createZone, fetchZoneExtent, fetchZones, getZone, submitReview, VersionConflictError } from "./api";

const json = (status: number, body: unknown, contentType = "application/json") =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": contentType } });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe("fetchZones", () => {
  it("requests /api/zones with bbox, sort, optional status and the abort signal", async () => {
    fetchMock.mockResolvedValue(json(200, { type: "FeatureCollection", features: [], truncated: false }));
    const controller = new AbortController();

    await fetchZones({ bbox: "22,44,40,52", status: "confirmed", sort: "oldest" }, controller.signal);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/zones?bbox=22%2C44%2C40%2C52&sort=oldest&status=confirmed");
    expect(init.signal).toBe(controller.signal);
  });

  it("omits status when filtering by all statuses", async () => {
    fetchMock.mockResolvedValue(json(200, { type: "FeatureCollection", features: [], truncated: true }));

    const result = await fetchZones({ bbox: "1,2,3,4", sort: "newest" });

    expect(fetchMock.mock.calls[0][0]).toBe("/api/zones?bbox=1%2C2%2C3%2C4&sort=newest");
    expect(result.truncated).toBe(true);
  });
});

describe("fetchZoneExtent", () => {
  it("requests zones of the whole world and returns their common extent", async () => {
    fetchMock.mockResolvedValue(
      json(200, {
        type: "FeatureCollection",
        truncated: false,
        features: [
          { type: "Feature", id: "a", properties: {}, geometry: { type: "Polygon", coordinates: [[[30, 50], [31, 50], [31, 51], [30, 50]]] } },
          { type: "Feature", id: "k", properties: {}, geometry: { type: "Polygon", coordinates: [[[15.7, 50.7], [15.8, 50.7], [15.8, 50.8], [15.7, 50.7]]] } },
        ],
      }),
    );
    const controller = new AbortController();

    const extent = await fetchZoneExtent(controller.signal);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/zones?bbox=-180%2C-90%2C180%2C90&sort=newest");
    expect(init.signal).toBe(controller.signal);
    expect(extent).toEqual([[50, 15.7], [51, 31]]);
  });

  it("returns null when there are no zones", async () => {
    fetchMock.mockResolvedValue(json(200, { type: "FeatureCollection", features: [], truncated: false }));

    expect(await fetchZoneExtent()).toBeNull();
  });
});

describe("errors", () => {
  it("raises ApiError with the problem detail", async () => {
    fetchMock.mockResolvedValue(
      json(400, { title: "Bad Request", status: 400, detail: "bbox must contain four numbers" }, "application/problem+json"),
    );

    const error = await getZone("z1").catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(400);
    expect(error.message).toBe("bbox must contain four numbers");
  });

  it("falls back to a generic message when the body is not JSON", async () => {
    fetchMock.mockResolvedValue(new Response("<html>oops</html>", { status: 502 }));

    const error = await getZone("z1").catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(502);
    expect(error.message).toBe("Request failed with status 502.");
  });

  it("raises ApiError with status 0 on network failure", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const error = await getZone("z1").catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(0);
    expect(error.message).toMatch(/could not reach the server/i);
  });

  it("rethrows AbortError untouched", async () => {
    fetchMock.mockRejectedValue(new DOMException("Aborted", "AbortError"));

    const error = await fetchZones({ bbox: "1,2,3,4", sort: "newest" }).catch((e) => e);

    expect(error).toBeInstanceOf(DOMException);
    expect(error.name).toBe("AbortError");
  });
});

describe("submitReview", () => {
  it("posts decision, note and expectedVersion", async () => {
    fetchMock.mockResolvedValue(json(201, { id: "z1" }));

    await submitReview("z1", { decision: "rejected", note: "n", expectedVersion: 3 });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/zones/z1/reviews");
    expect(init.method).toBe("POST");
    expect(init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({ decision: "rejected", note: "n", expectedVersion: 3 });
  });

  it("raises VersionConflictError with the current version on 409", async () => {
    fetchMock.mockResolvedValue(
      json(409, { title: "Version conflict", status: 409, detail: "Reload the zone card", currentVersion: 4 },
        "application/problem+json"),
    );

    const error = await submitReview("z1", { decision: "confirmed", note: null, expectedVersion: 3 }).catch((e) => e);

    expect(error).toBeInstanceOf(VersionConflictError);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(409);
    expect(error.currentVersion).toBe(4);
  });
});

describe("createZone", () => {
  it("posts the rectangle and returns the created feature", async () => {
    fetchMock.mockResolvedValue(json(201, { type: "Feature", id: "new" }, "application/geo+json"));

    const created = await createZone({
      bbox: [30, 50, 31, 51], kind: "water", observedAt: "2026-03-01T10:00:00Z", hypothesis: "h",
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/zones");
    expect(JSON.parse(init.body)).toEqual({
      bbox: [30, 50, 31, 51], kind: "water", observedAt: "2026-03-01T10:00:00Z", hypothesis: "h",
    });
    expect(created.id).toBe("new");
  });
});
