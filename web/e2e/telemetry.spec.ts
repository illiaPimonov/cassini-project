import { randomUUID } from "node:crypto";
import { expect, test } from "./fixtures";
import type { APIRequestContext, Page } from "@playwright/test";

const DEVICE = "d3e0b001-0000-4000-8000-000000000001";
const DAY = "2026-03-01";
const at = (i: number) => new Date(Date.parse(`${DAY}T00:00:00Z`) + i * 5 * 60_000).toISOString().replace(".000Z", "Z");

/** A closed day-long session with 288 synthetic readings every 5 minutes. */
async function seedSession(request: APIRequestContext): Promise<string> {
  const id = randomUUID();
  expect((await request.post("/api/sessions", { data: { id, deviceId: DEVICE, startedAt: `${DAY}T00:00:00Z` } })).status()).toBe(201);
  const readings = Array.from({ length: 288 }, (_, i) => ({
    sequence: i + 1,
    observedAt: at(i),
    value: Math.round((55 + 10 * Math.sin((i / 288) * 2 * Math.PI)) * 100) / 100,
    data: { battery: 100 - Math.floor(i / 96) },
  }));
  const posted = await request.post(`/api/sessions/${id}/readings`, { data: { readings } });
  expect(await posted.json()).toEqual({ accepted: 288, duplicates: 0 });
  expect((await request.patch(`/api/sessions/${id}`, { data: { endedAt: `2026-03-02T00:00:00Z` } })).status()).toBe(200);
  return id;
}

const chart = (page: Page) => page.getByRole("img", { name: /readings/ });
const table = (page: Page) => page.getByRole("table");
const aggregates = (page: Page) => page.getByRole("region", { name: "Aggregates" });

async function expectSameWindow(page: Page, from: string, to: string, count: number) {
  for (const view of [chart(page), table(page), aggregates(page)]) {
    await expect(view).toHaveAttribute("data-window-from", from);
    await expect(view).toHaveAttribute("data-window-to", to);
  }
  await expect(chart(page).locator("circle[data-sequence]")).toHaveCount(count);
  await expect(table(page).locator("tbody tr")).toHaveCount(count);
  await expect(aggregates(page).getByTestId("agg-count")).toHaveText(String(count));
}

test("chart, table and aggregates use the same time window", async ({ page, request }) => {
  const sessionId = await seedSession(request);

  await page.goto("/");
  await page.getByRole("link", { name: "Telemetry" }).click();
  await expect(page).toHaveURL(/\/telemetry$/);
  await page.getByLabel("Session").selectOption(sessionId);

  // Default window: the whole session.
  await expectSameWindow(page, `${DAY}T00:00:00Z`, "2026-03-02T00:00:00Z", 288);

  // A sub-window [06:00, 12:00): 72 readings, 12:00 itself excluded.
  await page.getByLabel("From (UTC)").fill(`${DAY}T06:00`);
  await page.getByLabel("To (UTC)").fill(`${DAY}T12:00`);
  await page.getByRole("button", { name: "Apply" }).click();
  await expectSameWindow(page, `${DAY}T06:00:00Z`, `${DAY}T12:00:00Z`, 72);

  const rows = table(page).locator("tbody tr");
  await expect(rows.first()).toContainText(`${DAY} 06:00 UTC`);
  await expect(rows.last()).toContainText(`${DAY} 11:55 UTC`);

  // The aggregates are exactly the min / max / mean of the rows in the table.
  const values = (await table(page).getByTestId("reading-value").allTextContents()).map(Number);
  const fmt = (v: number) => `${v.toFixed(2)} %`;
  await expect(aggregates(page).getByTestId("agg-min")).toHaveText(fmt(Math.min(...values)));
  await expect(aggregates(page).getByTestId("agg-max")).toHaveText(fmt(Math.max(...values)));
  await expect(aggregates(page).getByTestId("agg-avg")).toHaveText(fmt(values.reduce((a, b) => a + b, 0) / values.length));
});

test("an empty window shows No measurements everywhere", async ({ page, request }) => {
  const sessionId = await seedSession(request);
  await page.goto("/telemetry");
  await page.getByLabel("Session").selectOption(sessionId);
  await expect(table(page).locator("tbody tr")).toHaveCount(288);

  await page.getByLabel("From (UTC)").fill("2026-03-05T00:00");
  await page.getByLabel("To (UTC)").fill("2026-03-05T06:00");
  await page.getByRole("button", { name: "Apply" }).click();

  await expect(page.getByText("No measurements")).toHaveCount(3);
  await expect(aggregates(page)).toHaveAttribute("data-window-from", "2026-03-05T00:00:00Z");
});
