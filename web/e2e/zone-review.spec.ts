import { DECISIONS, DEMO, expect, test } from "./fixtures";
import type { Page } from "@playwright/test";

const polygon = (page: Page, id: string) => page.locator(`path.zone-${id}`);
const card = (page: Page) => page.getByRole("region", { name: "Zone card" });

async function openZone(page: Page, id: string) {
  await expect(polygon(page, id)).toBeVisible();
  await polygon(page, id).click();
  await expect(card(page).getByTestId("zone-status")).toBeVisible();
}

test("map shows the three labelled demo zones over stubbed tiles", async ({ page, tileRequests }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Zone map" })).toBeVisible();
  for (const id of Object.values(DEMO)) await expect(polygon(page, id)).toBeVisible();
  const list = page.getByRole("list", { name: "Zones in view" });
  await expect(list.getByText("Demo")).toHaveCount(3);
  expect(tileRequests.length).toBeGreaterThan(0);
});

test("select a zone, save a decision, reload and see the saved status", async ({ page }) => {
  await page.goto("/");
  await openZone(page, DEMO.snow);
  await expect(card(page)).toContainText("[DEMO] Synthetic data.");

  // Works on a fresh or a reused database: always pick a decision that differs from the current status.
  const current = (await card(page).getByTestId("zone-status").textContent())!.trim();
  const version = Number(await card(page).getByTestId("zone-version").textContent());
  const decision = DECISIONS.find((d) => d !== current)!;
  const note = `e2e ${Date.now()}`;

  await card(page).getByLabel("Decision").selectOption(decision);
  await card(page).getByLabel("Note").fill(note);
  await card(page).getByRole("button", { name: "Save decision" }).click();

  await expect(card(page).getByRole("status")).toHaveText("Decision saved.");
  await expect(card(page).getByTestId("zone-status")).toHaveText(decision);
  await expect(card(page).getByTestId("zone-version")).toHaveText(String(version + 1));
  await expect(polygon(page, DEMO.snow)).toHaveClass(new RegExp(`zone-status-${decision}`));

  await page.reload();
  await openZone(page, DEMO.snow);

  await expect(card(page).getByTestId("zone-status")).toHaveText(decision);
  await expect(card(page).getByTestId("zone-version")).toHaveText(String(version + 1));
  await expect(card(page).getByRole("list", { name: "Review history" })).toContainText(note);
});

test("409: a stale card shows the conflict and reloads", async ({ page, request }) => {
  await page.goto("/");
  await openZone(page, DEMO.water);
  const version = Number(await card(page).getByTestId("zone-version").textContent());

  // Another reviewer saves first, using the same version.
  const other = await request.post(`/api/zones/${DEMO.water}/reviews`, {
    data: { decision: "inconclusive", note: "other reviewer", expectedVersion: version },
  });
  expect(other.status()).toBe(201);

  await card(page).getByLabel("Decision").selectOption("confirmed");
  await card(page).getByRole("button", { name: "Save decision" }).click();

  await expect(card(page).getByRole("alert")).toContainText("changed by another review");
  await expect(card(page).getByTestId("zone-version")).toHaveText(String(version + 1));
  await expect(card(page).getByTestId("zone-status")).toHaveText("inconclusive");
  await expect(card(page).getByRole("list", { name: "Review history" })).toContainText("other reviewer");
});

test("draw a rectangle and create a zone", async ({ page }) => {
  await page.goto("/");
  await expect(polygon(page, DEMO.snow)).toBeVisible();
  const map = page.getByLabel("Map of Ukraine");
  const box = (await map.boundingBox())!;

  await page.getByRole("button", { name: "Draw rectangle" }).click();
  // Two corners in the south-east of the view, away from the demo zones.
  await map.click({ position: { x: box.width * 0.78, y: box.height * 0.72 } });
  await map.click({ position: { x: box.width * 0.86, y: box.height * 0.8 } });

  const form = page.getByRole("form", { name: "New zone" });
  await expect(form).toBeVisible();
  const hypothesis = `e2e rectangle ${Date.now()}`;
  await form.getByLabel("Kind").selectOption("vegetation");
  await form.getByLabel("Hypothesis").fill(hypothesis);
  await form.getByRole("button", { name: "Create zone" }).click();

  await expect(card(page)).toContainText(hypothesis);
  await expect(card(page).getByTestId("zone-status")).toHaveText("pending");
  await expect(card(page).getByTestId("zone-version")).toHaveText("1");
  await expect(page.getByRole("list", { name: "Zones in view" })).toContainText("Vegetation change");
});

test("status filter and sort update the layer", async ({ page, request }) => {
  // Make sure exactly one known demo zone is rejected, whatever state the database is in.
  const snow = await (await request.get(`/api/zones/${DEMO.snow}`)).json();
  if (snow.properties.status !== "rejected") {
    const saved = await request.post(`/api/zones/${DEMO.snow}/reviews`, {
      data: { decision: "rejected", note: "e2e filter", expectedVersion: snow.properties.version },
    });
    expect(saved.status()).toBe(201);
  }

  await page.goto("/");
  const list = page.getByRole("list", { name: "Zones in view" });
  await expect(polygon(page, DEMO.vegetation)).toBeVisible();

  const sorted = page.waitForResponse((r) => r.url().includes("/api/zones?") && r.url().includes("sort=oldest"));
  await page.getByLabel("Sort").selectOption("oldest");
  await sorted;
  // Oldest first, whatever other zones the database holds.
  await expect(list.getByRole("button").first()).toBeVisible();
  const times = (await list.getByRole("button").allInnerTexts()).map((t) => t.match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/)![0]);
  expect(times).toEqual([...times].sort());

  const filtered = page.waitForResponse((r) => r.url().includes("/api/zones?") && r.url().includes("status=rejected"));
  await page.getByLabel("Status").selectOption("rejected");
  await filtered;
  // On a reused database other demo zones may be rejected too: compare with their current status.
  for (const id of Object.values(DEMO)) {
    const zone = await (await request.get(`/api/zones/${id}`)).json();
    await expect(polygon(page, id)).toHaveCount(zone.properties.status === "rejected" ? 1 : 0);
  }
  await expect(polygon(page, DEMO.snow)).toBeVisible();
  const items = list.getByRole("button");
  await expect(items.first()).toBeVisible();
  for (const item of await items.all()) await expect(item).toContainText("rejected");
});
