import { execFileSync } from "node:child_process";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

/**
 * Krkonose snow change demo: the sentinel-demo command creates the zone from demo/sentinel2/, its incident and a synthetic
 * sound observation (through the collector). Locally it runs from sentinel-demo/.venv against the throwaway API of
 * e2e/backend.sh; against Docker Compose set E2E_SENTINEL="docker compose --profile sentinel run --rm -T sentinel-demo".
 */
const ROOT = path.join(import.meta.dirname, "..", "..");
const API_URL =
  process.env.E2E_API_URL ?? (process.env.E2E_BASE_URL ? undefined : `http://127.0.0.1:${process.env.E2E_API_PORT ?? "58180"}`);
/** `Incident <8 hex>`: the first 8 hex of SHA-256 of the zone id. */
const TITLE = /^Incident [0-9a-f]{8}$/;
const NOTE =
  "Training scenario. Snow cover change detected on Copernicus Sentinel-2 imagery; acoustic sensors dispatched to the zone.";

interface DemoResult {
  zoneId: string;
  eventId: string;
  observationId: string;
  synthetic: boolean;
  sceneIds: string[];
}

function runDemo(): DemoResult | null {
  let cmd: string, args: string[], cwd = ROOT, env: NodeJS.ProcessEnv = process.env;
  if (process.env.E2E_SENTINEL) {
    [cmd, ...args] = process.env.E2E_SENTINEL.split(" ").filter(Boolean);
  } else if (API_URL) {
    cmd = path.join(ROOT, "sentinel-demo", ".venv", "bin", "python");
    args = ["-m", "sentinel_demo", "run"];
    cwd = path.join(ROOT, "sentinel-demo");
    env = {
      ...process.env,
      API_URL,
      SENTINEL_COLLECTOR: `${path.join(ROOT, "collector", ".venv", "bin", "python")} -m cassini_collector`,
      SENTINEL_COLLECTOR_CWD: path.join(ROOT, "collector"),
    };
  } else {
    return null;
  }
  const out = execFileSync(cmd, args, { cwd, env, encoding: "utf8", timeout: 300_000 });
  return JSON.parse(out.trim().split("\n").at(-1)!);
}

/** All product text is English. */
async function expectNoCyrillic(page: Page) {
  expect(await page.locator("body").innerText()).not.toMatch(/[\u0400-\u04FF]/);
}

async function expectEventCard(page: Page, demo: DemoResult) {
  const card = page.locator("article.event-card");
  await expect(card.getByRole("heading", { name: TITLE })).toBeVisible();
  await expect(card).toContainText(NOTE);
  const linked = card.getByRole("region", { name: "Acoustic" });
  await expect(linked.locator("[data-observation-id]")).toHaveCount(1);
  const observation = linked.locator(`[data-observation-id="${demo.observationId}"]`);
  await expect(observation.locator(".badge-synthetic")).toHaveText("synthetic");
  await expect(observation.getByRole("region", { name: "Acoustic features" })).toBeVisible();
  await expect(observation.getByTestId("feature-peakLevel")).toHaveText("200");
  await expect(observation.getByTestId("analysis-status")).toHaveText("ok");
  await expect(card.getByRole("region", { name: "Zone" })).toContainText("Snow");
}

test("Krkonose demo: zone on the map, its incident with only its own synthetic sound, also after reload", async ({
  page,
  tileRequests,
}) => {
  const demo = runDemo();
  test.skip(demo === null, "set E2E_SENTINEL to run the demo of a running stack");

  const layer = page.waitForResponse(
    async (r) => r.url().includes("/api/zones?") && r.ok() && (await r.text()).includes(demo!.zoneId),
  );
  await page.goto(`/?zone=${demo!.zoneId}`);
  await layer; // the zone comes from the ordinary bbox request of the map
  await expect(page.locator(`path.zone-${demo!.zoneId}`)).toBeVisible();
  expect(tileRequests.length).toBeGreaterThan(0);

  const zoneCard = page.getByRole("region", { name: "Zone card" });
  const provenance = zoneCard.getByRole("region", { name: "Image provenance" });
  for (const id of demo!.sceneIds) await expect(provenance).toContainText(id);
  await expect(zoneCard.getByTestId("copernicus-attribution")).toContainText("Contains modified Copernicus Sentinel data");
  if (demo!.synthetic) {
    await expect(zoneCard.getByTestId("simulation-note")).toHaveText("Simulated change on Copernicus Sentinel-2 imagery");
  } else {
    await expect(zoneCard.getByTestId("simulation-note")).toHaveCount(0);
  }
  const sounds = zoneCard.getByRole("region", { name: "Acoustic observations" });
  await expect(sounds.getByRole("listitem")).toHaveCount(1);
  await expect(sounds.getByRole("listitem").first()).toContainText("synthetic");

  await zoneCard.getByRole("region", { name: "Incident of the zone" }).getByRole("link", { name: TITLE }).click();
  await expect(page).toHaveURL(new RegExp(`/incidents/${demo!.eventId}$`));
  await expect(page.getByRole("region", { name: "Zone map" }).locator(`path.zone-${demo!.zoneId}`)).toBeVisible();
  await expectNoCyrillic(page);
  await expectEventCard(page, demo!);

  await page.reload(); // read back from the API, not from client state
  await expectEventCard(page, demo!);

  await page.locator("article.event-card").getByRole("link", { name: "Show zone on map" }).click();
  await expect(page.locator(`path.zone-${demo!.zoneId}`)).toBeVisible();
  await page.reload();
  await expect(page.locator(`path.zone-${demo!.zoneId}`)).toBeVisible();
  await expect(page.getByRole("region", { name: "Image provenance" })).toContainText(demo!.sceneIds[0]);
});

test("the first view without ?zone= fits all zones, so the Krkonose polygon is on the map", async ({ page }) => {
  const demo = runDemo();
  test.skip(demo === null, "set E2E_SENTINEL to run the demo of a running stack");

  await page.goto("/");

  await expect(page.locator(`path.zone-${demo!.zoneId}`)).toBeVisible();
  await expectNoCyrillic(page);
  await expect(page.getByRole("list", { name: "Zones in view" }).getByRole("button")).not.toHaveCount(0);
  await expect(page.locator(`[data-zone-id="${demo!.zoneId}"]`)).toBeVisible();
});
