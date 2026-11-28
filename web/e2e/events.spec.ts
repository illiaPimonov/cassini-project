import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { APIRequestContext, Page } from "@playwright/test";
import { DEMO, expect, test } from "./fixtures";

/**
 * The browser proxy does not forward /ingest/*, so synthetic packets are posted straight to the API:
 * locally to the throwaway API of e2e/backend.sh, or to E2E_API_URL. Against a running Compose stack
 * without E2E_API_URL the tests use a synthetic observation the collector already delivered.
 */
const API_URL =
  process.env.E2E_API_URL ?? (process.env.E2E_BASE_URL ? undefined : `http://127.0.0.1:${process.env.E2E_API_PORT ?? "58180"}`);

const MOCK_V2 = JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "..", "contracts", "fixtures", "mock_v2.json"), "utf8"));

/** mock_v2 for a fresh device, shifted to now so it is the newest observation in the list. */
function freshMessage() {
  const m = structuredClone(MOCK_V2);
  const shift = Date.now() - Date.parse(m.platformAt);
  const move = (iso: string) => new Date(Date.parse(iso) + shift).toISOString();
  m.deviceExternalId = `e2e-${randomUUID().slice(0, 8)}`;
  m.platformAt = move(m.platformAt);
  m.decoded.messageAt = move(m.decoded.messageAt);
  m.decoded.interval.startAt = move(m.decoded.interval.startAt);
  m.decoded.interval.endAt = move(m.decoded.interval.endAt);
  for (const i of m.decoded.impulses) i.peakAt = move(i.peakAt);
  return m;
}

async function syntheticObservation(request: APIRequestContext): Promise<string> {
  if (API_URL) {
    const res = await request.post(`${API_URL}/ingest/messages`, { data: freshMessage() });
    expect(res.status()).toBe(201);
    return (await res.json()).observationId;
  }
  const page = await (await request.get("/api/observations?simulated=true&unlinked=true&limit=1")).json();
  test.skip(page.items.length === 0, "no unlinked synthetic observation from the collector");
  return page.items[0].id;
}

const listItem = (page: Page, id: string) => page.locator(`li[data-observation-id="${id}"]`);
const panel = (page: Page) => page.getByRole("region", { name: "Selected observation" });

test("ingest is not reachable through the browser proxy", async ({ request }) => {
  const res = await request.post("/api/ingest/messages", { data: freshMessage() });

  expect(res.status()).toBe(404);
});

test("create an event for a civil zone, link a synthetic observation and see its features on the card", async ({ page, request }) => {
  const observationId = await syntheticObservation(request);
  const title = `E2E water test ${randomUUID().slice(0, 6)}`;

  await page.goto("/");
  await page.getByRole("link", { name: "Events" }).click();
  await expect(page).toHaveURL(/\/events$/);

  const form = page.getByRole("form", { name: "New test event" });
  await form.getByLabel("Title").fill(title);
  await form.getByLabel("Zone").selectOption(DEMO.water);
  await form.getByLabel("Note").fill("synthetic packet, civil demo zone");
  await form.getByRole("button", { name: "Create event" }).click();
  await expect(page.getByRole("link", { name: `Open ${title}` })).toBeVisible();

  await page.getByLabel("Show").selectOption("unlinked");
  await listItem(page, observationId).getByRole("button").click();
  await expect(panel(page).getByTestId("observation-event")).toContainText("No event");
  await panel(page).getByLabel("Event").selectOption({ label: title });
  await panel(page).getByRole("button", { name: "Link to event" }).click();
  await expect(panel(page).getByRole("link", { name: title })).toBeVisible();

  await panel(page).getByRole("link", { name: title }).click();
  await expect(page).toHaveURL(/\/events\/[0-9a-f-]{36}$/);
  await page.reload(); // the card is read from the API, not from client state

  const card = page.locator("article.event-card");
  await expect(card.getByRole("heading", { name: title })).toBeVisible();
  await expect(card.getByRole("region", { name: "Zone" })).toContainText("Water surface change");
  const observation = card.locator(`[data-observation-id="${observationId}"]`);
  await expect(observation.getByRole("region", { name: "Origin" })).toContainText("synthetic");
  await expect(observation.getByRole("region", { name: "Origin" })).toContainText("decoded");
  const features = observation.getByRole("region", { name: "Acoustic features" });
  await expect(features.getByTestId("feature-impulseTypeName")).not.toHaveText("—");
  await expect(features.getByTestId("feature-peakLevel")).toHaveText(/^\d+$/);
  if (API_URL) {
    // Exact values of the canonical mock_v2 fixture.
    await expect(features.getByTestId("feature-peakLevel")).toHaveText("200");
    await expect(features.getByTestId("feature-widthLeftMs")).toHaveText("—");
    await expect(observation.getByRole("table", { name: "Impulses" }).locator("tbody tr")).toHaveCount(2);
  }
});

test("an observation without an event is shown as No event", async ({ page, request }) => {
  const observationId = await syntheticObservation(request);

  await page.goto("/events");
  await page.getByLabel("Show").selectOption("unlinked");

  const item = listItem(page, observationId);
  await expect(item).toContainText("No event");
  await expect(item).toContainText("synthetic");
  await item.getByRole("button").click();
  await expect(panel(page).getByTestId("observation-event")).toHaveText("Event: No event");
  await expect(panel(page).getByRole("region", { name: "Origin" })).toContainText("synthetic");
  await expect(panel(page).getByRole("button", { name: "Link to event" })).toBeVisible();
});
