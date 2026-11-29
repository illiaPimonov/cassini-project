import { test as base, expect, type APIRequestContext } from "@playwright/test";
import path from "node:path";

const TILE = path.join(import.meta.dirname, "assets", "tile.png");

/**
 * Every test gets map tiles from a local stub and cannot reach any other external host,
 * so results never depend on the tile server or the network.
 */
export const test = base.extend<{ tileRequests: string[] }>({
  tileRequests: [
    async ({ page, baseURL }, use) => {
      const tiles: string[] = [];
      const appOrigin = new URL(baseURL!).origin;
      await page.route(
        (url) => url.origin !== appOrigin,
        (route) => {
          const url = route.request().url();
          if (/\/\d+\/\d+\/\d+\.png(\?.*)?$/.test(url)) {
            tiles.push(url);
            return route.fulfill({ path: TILE, contentType: "image/png" });
          }
          return route.abort("blockedbyclient");
        },
      );
      await use(tiles);
    },
    { auto: true },
  ],
});

export { expect };

export const DEMO = {
  snow: "d3e0a001-0000-4000-8000-000000000001",
  water: "d3e0a001-0000-4000-8000-000000000002",
  vegetation: "d3e0a001-0000-4000-8000-000000000003",
} as const;

export const DECISIONS = ["confirmed", "rejected", "inconclusive"] as const;

/** A new small civil test zone near Kyiv (a zone has one incident, so incident tests need their own zone). */
export async function civilZone(request: APIRequestContext, kind: "snow" | "water" | "vegetation"): Promise<string> {
  const west = 30.2 + Math.random() * 0.5;
  const south = 50.2 + Math.random() * 0.3;
  const response = await request.post("/api/zones", {
    data: {
      bbox: [west, south, west + 0.02, south + 0.015],
      kind,
      observedAt: new Date().toISOString(),
      hypothesis: `E2E civil ${kind} test zone`,
    },
  });
  expect(response.status()).toBe(201);
  return (await response.json()).id;
}
