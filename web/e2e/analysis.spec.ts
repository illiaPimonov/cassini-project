import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { APIRequestContext, Page } from "@playwright/test";
import { civilZone, expect, test } from "./fixtures";

/**
 * mock_v2 goes through the real collector (`replay`: decoding, external analysis, durable queue, HTTP delivery).
 * Locally the collector venv sends to the throwaway API of e2e/backend.sh. Against Docker Compose set
 * E2E_COLLECTOR="docker compose run --rm -T --no-deps collector" (scripts/verify-compose.sh does this).
 */
const ROOT = path.join(import.meta.dirname, "..", "..");
const API_URL =
  process.env.E2E_API_URL ?? (process.env.E2E_BASE_URL ? undefined : `http://127.0.0.1:${process.env.E2E_API_PORT ?? "58180"}`);
const MOCK_V2 = JSON.parse(readFileSync(path.join(ROOT, "contracts", "fixtures", "mock_v2.json"), "utf8"));

function collector(): { cmd: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv } | null {
  if (process.env.E2E_COLLECTOR) {
    const [cmd, ...args] = process.env.E2E_COLLECTOR.split(" ").filter(Boolean);
    return { cmd, args, cwd: ROOT, env: process.env };
  }
  if (!API_URL) return null;
  const queue = path.join(mkdtempSync(path.join(tmpdir(), "e2e-collector-")), "outbox.sqlite3");
  return {
    cmd: path.join(ROOT, "collector", ".venv", "bin", "python"),
    args: ["-m", "cassini_collector"],
    cwd: path.join(ROOT, "collector"),
    env: { ...process.env, CASSINI_API_URL: API_URL, COLLECTOR_QUEUE: queue },
  };
}

/** The mock_v2 platform message, moved by whole hours to now so the measurement hour resolves the same way. */
function platformMessage() {
  const shift = Math.floor((Date.now() - Date.parse(MOCK_V2.platformAt)) / 3_600_000) * 3_600_000;
  const move = (iso: string) => new Date(Date.parse(iso) + shift).toISOString();
  const value = structuredClone(MOCK_V2.rawPayload);
  value.messageDateUtc = move(value.messageDateUtc);
  value.dopplerPosition.dateUtc = move(value.dopplerPosition.dateUtc);
  return { at: move(MOCK_V2.platformAt), value };
}

async function importThroughCollector(request: APIRequestContext): Promise<string> {
  const c = collector();
  test.skip(c === null, "set E2E_COLLECTOR to import through the collector of a running stack");
  const device = `e2e-analysis-${randomUUID().slice(0, 8)}`;
  const out = execFileSync(c!.cmd, [...c!.args, "replay", "--device", device, "--asset", "payload", "--max-wait", "60"], {
    cwd: c!.cwd,
    env: c!.env,
    input: JSON.stringify(platformMessage()) + "\n",
    encoding: "utf8",
    timeout: 120_000,
  });
  expect(out).toContain('"pending": 0, "review": 0');

  const page = await (await request.get("/api/observations?simulated=true&unlinked=true&limit=200")).json();
  const mine = page.items.filter((o: { deviceExternalId: string }) => o.deviceExternalId === device);
  expect(mine).toHaveLength(1);
  return mine[0].id;
}

/** Exact analysis of the canonical mock_v2 fixture (computed by the external analyzer in the collector). */
async function expectMockV2Analysis(scope: ReturnType<Page["locator"]>) {
  const analysis = scope.getByRole("region", { name: "Analysis" });
  const features = MOCK_V2.acousticAnalysis.features;
  await expect(analysis.getByTestId("analysis-version")).toHaveText(String(MOCK_V2.acousticAnalysis.analyzerVersion));
  await expect(analysis.getByTestId("analysis-status")).toHaveText("ok");
  await expect(analysis.getByTestId("analysis-peakContrast")).toHaveText(String(features.peakContrast));
  await expect(analysis.getByTestId("analysis-peakPositionRatio")).toHaveText("0.267");
  await expect(analysis.getByTestId("analysis-widthAsymmetryMs")).toHaveText("—");
  await expect(analysis.getByTestId("analysis-impulseCount")).toHaveText("2");
  await expect(analysis.getByTestId("analysis-maxImpulseLevel")).toHaveText("220");
  await expect(analysis.getByTestId("analysis-impulseTimeSpanMs")).toHaveText("30400 ms");
  await expect(analysis.getByTestId("analysis-meanDominantFreqHz")).toHaveText("1000 Hz");
}

test("mock_v2 imported through the collector shows its analysis on the observation and, after linking, on the incident card", async ({
  page,
  request,
}) => {
  const observationId = await importThroughCollector(request);
  const title = `E2E analysis ${randomUUID().slice(0, 6)}`;
  const created = await request.post("/api/events", {
    data: { title, occurredAt: new Date().toISOString(), zoneId: await civilZone(request, "snow"), note: "synthetic mock_v2 via collector" },
  });
  expect(created.status()).toBe(201);
  expect((await created.json()).observations).toEqual([]);

  await page.goto("/incidents");
  await page.getByLabel("Show").selectOption("unlinked");
  await page.locator(`li[data-observation-id="${observationId}"]`).getByRole("button").click();
  const panel = page.getByRole("region", { name: "Selected observation" });
  await expectMockV2Analysis(panel);

  await panel.getByLabel("Incident").selectOption({ label: title });
  await panel.getByRole("button", { name: "Assign to incident" }).click();
  await panel.getByRole("link", { name: title }).click();
  await expect(page).toHaveURL(/\/incidents\/[0-9a-f-]{36}$/);
  await page.reload(); // read back from the API, not from client state

  const card = page.locator("article.event-card");
  await expect(card.getByRole("heading", { name: title })).toBeVisible();
  const linked = card.getByRole("region", { name: "Acoustic" });
  await expect(linked.locator("[data-observation-id]")).toHaveCount(1);
  await expectMockV2Analysis(linked.locator(`[data-observation-id="${observationId}"]`));
});
