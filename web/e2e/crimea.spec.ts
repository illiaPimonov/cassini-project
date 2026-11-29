import type { APIRequestContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures";

/**
 * Crimea demo, read-only: the tests find the ten sentinel-demo scenarios through GET requests and only look at them.
 * They never create, change or delete anything. Locally e2e/global-setup.ts loads the demo into the throwaway
 * backend first; against a running stack (E2E_BASE_URL) the stack must already hold it.
 */
const TITLE = /^Incident [0-9a-f]{8}$/;
const SIMULATED = "Simulated change on Copernicus Sentinel-2 imagery";

interface DemoCase {
  case: string;
  zoneId: string;
  eventId: string;
  incident: string;
  observationIds: string[];
  sceneIds: string[];
}

async function getJson<T>(request: APIRequestContext, url: string): Promise<T> {
  const response = await request.get(url);
  expect(response.status(), url).toBe(200);
  return response.json();
}

/** The demo scenarios as the API returns them (GET only). */
async function demoCases(request: APIRequestContext): Promise<DemoCase[]> {
  type Zone = { id: string; properties: { provenance?: { scenario?: string; case: string; sceneIds: string[] } } };
  const zones = await getJson<{ features: Zone[] }>(request, "/api/zones?bbox=-180,-90,180,90");
  const events = await getJson<{ id: string; zoneId: string; title: string }[]>(request, "/api/events");
  const cases: DemoCase[] = [];
  for (const z of zones.features.filter((f) => f.properties.provenance?.scenario === "crimea-demo")) {
    const own = events.filter((e) => e.zoneId === z.id);
    expect(own, `incidents of zone ${z.id}`).toHaveLength(1);
    const event = await getJson<{ observations: { id: string }[] }>(request, `/api/events/${own[0].id}`);
    cases.push({
      case: z.properties.provenance!.case,
      zoneId: z.id,
      eventId: own[0].id,
      incident: own[0].title,
      observationIds: event.observations.map((o) => o.id),
      sceneIds: z.properties.provenance!.sceneIds,
    });
  }
  return cases.sort((a, b) => a.case.localeCompare(b.case));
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

test.describe("Crimea demo (read-only)", () => {
  test("/ shows the ten Crimea zones without parameters", async ({ page, request, tileRequests }) => {
    const cases = await demoCases(request);
    expect(cases.map((c) => c.case)).toEqual(Array.from({ length: 10 }, (_, i) => `crimea-${String(i + 1).padStart(2, "0")}`));
    for (const c of cases) expect(c.observationIds.length, c.case).toBeGreaterThan(0);

    await page.goto("/");

    const list = page.getByRole("list", { name: "Zones in view" });
    for (const c of cases) {
      await expect(page.locator(`path.zone-${c.zoneId}`)).toBeAttached();
      // ~1 km zones are a few pixels at the overview zoom: each one also has a visible marker.
      await expect(page.locator(`path.zone-marker-${c.zoneId}`)).toBeVisible();
      await expect(list.locator(`[data-zone-id="${c.zoneId}"]`)).toBeVisible();
    }
    expect(tileRequests.length).toBeGreaterThan(0);
    await expectNoCyrillic(page);
  });

  test("zone card -> incident page with mini-map and the incident's own sound, also after reload", async ({ page, request }) => {
    const cases = await demoCases(request);
    const c = cases.find((x) => x.observationIds.length === 3) ?? cases[0];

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
