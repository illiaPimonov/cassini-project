import { test as base, expect } from "@playwright/test";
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
