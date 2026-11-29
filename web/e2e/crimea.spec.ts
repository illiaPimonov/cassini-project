import { execFileSync } from "node:child_process";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

/**
 * Crimea demo: the sentinel-demo command creates ten zones from demo/sentinel2/crimea-NN/, their incidents and 1-3
 * synthetic sound observations each (through the collector). Locally it runs from sentinel-demo/.venv against the
 * throwaway API of e2e/backend.sh; against Docker Compose set
 * E2E_SENTINEL="docker compose --profile sentinel run --rm -T sentinel-demo".
 */
const ROOT = path.join(import.meta.dirname, "..", "..");
const API_URL =
  process.env.E2E_API_URL ?? (process.env.E2E_BASE_URL ? undefined : `http://127.0.0.1:${process.env.E2E_API_PORT ?? "58180"}`);
const TITLE = /^Incident [0-9a-f]{8}$/;
const SIMULATED = "Simulated change on Copernicus Sentinel-2 imagery";

interface DemoCase {
  case: string;
  kind: string;
  place: string;
  zoneId: string;
  eventId: string;
  incident: string;
  observationIds: string[];
  sceneIds: string[];
}

interface DemoResult {
  zones: number;
  incidents: number;
  observations: number;
  cases: DemoCase[];
}

let demo: DemoResult | null | undefined;

function runDemo(): DemoResult | null {
  if (demo !== undefined) return demo;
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
    return (demo = null);
  }
  const out = execFileSync(cmd, args, { cwd, env, encoding: "utf8", timeout: 600_000 });
  return (demo = JSON.parse(out.trim().split("\n").at(-1)!));
}

/** Both preview images are shown and actually loaded (no empty or broken pictures). */
async function expectPreviews(scope: ReturnType<Page["locator"]>, caseId: string) {
  const previews = scope.getByRole("region", { name: "Before and after" });
  for (const role of ["before", "after"]) {
    const img = previews.locator(`img[src="/demo/sentinel2/${caseId}/${role}.png"]`);
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(512);
  }
}

/** All product text is English. */
async function expectNoCyrillic(page: Page) {
  expect(await page.locator("body").innerText()).not.toMatch(new RegExp("[\\u0400-\\u04FF]"));
}

async function expectIncidentPage(page: Page, c: DemoCase) {
  const zoneMap = page.getByRole("region", { name: "Zone map" });
  await expect(zoneMap.locator(`path.zone-${c.zoneId}`)).toBeVisible();
  await expectPreviews(zoneMap, c.case);
  await expect(zoneMap.getByTestId("preview-attribution")).toContainText("Contains modified Copernicus Sentinel data 2025");
  await expect(zoneMap).toContainText(SIMULATED);
  const card = page.locator("article.event-card");
  await expect(card.getByRole("heading", { name: TITLE })).toHaveText(c.incident);
  await expect(card).toContainText("acoustic sensors dispatched to the zone");
  const acoustic = card.getByRole("region", { name: "Acoustic" });
  await expect(acoustic.locator("[data-observation-id]")).toHaveCount(c.observationIds.length);
  for (const id of c.observationIds) {
    const observation = acoustic.locator(`[data-observation-id="${id}"]`);
    await expect(observation.locator(".badge-synthetic")).toHaveText("synthetic");
    await expect(observation.getByRole("region", { name: "Acoustic features" })).toBeVisible();
    await expect(observation.getByTestId("analysis-status")).toHaveText("ok");
  }
  await expectNoCyrillic(page);
}

test.describe("Crimea demo", () => {
  test.setTimeout(300_000);

  test("/ shows the ten Crimea zones without parameters", async ({ page, tileRequests }) => {
    const d = runDemo();
    test.skip(d === null, "set E2E_SENTINEL to run the demo of a running stack");
    expect([d!.zones, d!.incidents, d!.cases.length]).toEqual([10, 10, 10]);

    await page.goto("/");

    const list = page.getByRole("list", { name: "Zones in view" });
    for (const c of d!.cases) {
      await expect(page.locator(`path.zone-${c.zoneId}`)).toBeAttached();
      // ~1 km zones are a few pixels at the overview zoom: each one also has a visible marker.
      await expect(page.locator(`path.zone-marker-${c.zoneId}`)).toBeVisible();
      await expect(list.locator(`[data-zone-id="${c.zoneId}"]`)).toBeVisible();
    }
    expect(tileRequests.length).toBeGreaterThan(0);
    await expectNoCyrillic(page);
  });

  test("zone card -> incident page with mini-map and the incident's own sound, also after reload", async ({ page }) => {
    const d = runDemo();
    test.skip(d === null, "set E2E_SENTINEL to run the demo of a running stack");
    const c = d!.cases.find((x) => x.observationIds.length === 3) ?? d!.cases[0];

    await page.goto(`/?zone=${c.zoneId}`);
    const zoneCard = page.getByRole("region", { name: "Zone card" });
    await expect(zoneCard.getByTestId("simulation-note")).toHaveText(SIMULATED);
    await expect(zoneCard.getByRole("region", { name: "Image provenance" })).toContainText(c.sceneIds[0]);
    await expect(zoneCard.getByTestId("copernicus-attribution")).toContainText("Contains modified Copernicus Sentinel data");
    await expectPreviews(zoneCard, c.case);
    const sounds = zoneCard.getByRole("region", { name: "Acoustic observations" });
    await expect(sounds.getByRole("listitem")).toHaveCount(c.observationIds.length);
    const incident = zoneCard.getByRole("region", { name: "Incident of the zone" });
    await expect(incident).toContainText(`${c.observationIds.length} acoustic observations`);

    await incident.getByRole("link", { name: TITLE }).click();
    await expect(page).toHaveURL(new RegExp(`/incidents/${c.eventId}$`));
    await expectIncidentPage(page, c);

    await page.reload(); // read back from the API, not from client state
    await expectIncidentPage(page, c);
  });
});
