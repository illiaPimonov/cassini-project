import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const zone = (n: number) => `d3e0a002-0000-4000-8000-${String(n).padStart(12, "0")}`;
const polygon = (page: Page, n: number) => page.locator(`path.zone-${zone(n)}`);
const observations = (page: Page) => page.getByRole("region", { name: "Звуковые наблюдения" });

test.skip(process.env.E2E_ACOUSTIC_DEMO !== "1", "requires the acoustic demo Compose project");

test("renders ten database polygons and reloads the list when the map bounds change", async ({ page }) => {
  const initial = page.waitForResponse((r) => r.url().includes("/api/zones?") && r.ok());
  await page.goto("/");
  expect((await (await initial).json()).features).toHaveLength(10);
  await expect(page.locator("path.zone-polygon")).toHaveCount(10);

  const moved = page.waitForResponse((r) => r.url().includes("/api/zones?") && r.ok());
  await page.getByRole("button", { name: "Zoom in" }).click();
  expect((await moved).url()).not.toBe((await initial).url());
});

test("shows the selected polygon's simulated sound records and the empty state", async ({ page }) => {
  await page.goto("/");
  await polygon(page, 1).click();
  await expect(observations(page).getByRole("listitem")).toHaveCount(3);
  for (const sound of ["Дождь", "Ветер", "Птицы"]) {
    const row = observations(page).getByRole("listitem").filter({ hasText: sound });
    await expect(row).toContainText("Симуляция");
    await expect(row).toContainText("cassini-ecology-demo");
    await expect(row).toContainText("2026");
  }

  await polygon(page, 10).click();
  await expect(observations(page)).toContainText("Нет звуковых наблюдений.");
});

test("ignores a delayed response for a previous zone and shows request errors", async ({ page }) => {
  let release!: () => void;
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const finished = new Promise<void>((resolve) => { finish = resolve; });
  await page.route(`**/api/zones/${zone(1)}/observations`, async (route) => {
    await gate;
    try {
      await route.fulfill({
        json: [{
          id: "old",
          soundType: "Запоздалая запись",
          observedAt: "2026-11-28T08:00:00Z",
          sourceSystem: "test",
          simulated: true,
        }],
      });
    } finally {
      finish();
    }
  });
  await page.route(`**/api/zones/${zone(2)}/observations`, (route) =>
    route.fulfill({ status: 503, json: { detail: "Тестовая ошибка" } }),
  );

  await page.goto("/");
  const first = page.waitForRequest(`**/api/zones/${zone(1)}/observations`);
  await polygon(page, 1).click();
  await first;
  await expect(observations(page)).toContainText("Загрузка наблюдений…");

  await polygon(page, 10).click();
  await expect(observations(page)).toContainText("Нет звуковых наблюдений.");
  release();
  await finished;
  await expect(observations(page)).toContainText("Нет звуковых наблюдений.");
  await expect(observations(page)).not.toContainText("Запоздалая запись");

  await polygon(page, 2).click();
  await expect(observations(page).getByRole("alert")).toContainText("Тестовая ошибка");
});

test("shows saved acoustic features and analysis for the 09:50 demo observation", async ({ page }) => {
  await page.goto("/events/d3e0e002-0000-4000-8000-000000000009");
  const row = page.locator('.observation[data-observation-id="d3e0c002-0000-4000-8000-000000000011"]');
  await expect(row.getByTestId("feature-peakLevel")).toHaveText("200", { timeout: 5000 });
  await expect(row.getByTestId("analysis-status")).toHaveText("ok");
  await expect(row.getByTestId("analysis-peakContrast")).toHaveText("170");
});

test("opens acoustic analysis on the map and switches observations without leaving it", async ({ page }) => {
  await page.goto("/");
  await polygon(page, 1).click();
  const panel = observations(page).getByRole("region", { name: "Подробности наблюдения" });
  await expect(panel.getByTestId("analysis-peakContrast")).toHaveText("170", { timeout: 5000 });
  await expect(panel.locator('[data-observation-id$="000000000003"]')).toHaveCount(1);

  await observations(page).getByRole("button", { name: /Дождь/ }).click();
  await expect(panel.locator('[data-observation-id$="000000000001"]')).toHaveCount(1);
  await expect(panel.getByTestId("feature-peakLevel")).toHaveText("200");
  await expect(page).toHaveURL("/");

  await polygon(page, 10).click();
  await expect(observations(page)).toContainText("Нет звуковых наблюдений.");
  await expect(panel).toHaveCount(0);
});
