import { defineConfig, devices } from "@playwright/test";

/**
 * Local run (default): starts a throwaway PostGIS + API (e2e/backend.sh) and `next start`; e2e/global-setup.ts loads
 * the Crimea demo into that throwaway database. The tests only read.
 * Against a running stack: E2E_BASE_URL=<url> npx playwright test (read-only; nothing is set up or written).
 */
const external = process.env.E2E_BASE_URL;
const API_PORT = process.env.E2E_API_PORT ?? "58180";
const WEB_PORT = process.env.E2E_WEB_PORT ?? "3100";

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: external ?? `http://127.0.0.1:${WEB_PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1400, height: 900 } } }],
  webServer: external
    ? undefined
    : [
        {
          command: "./e2e/backend.sh",
          url: `http://127.0.0.1:${API_PORT}/health/ready`,
          timeout: 180_000,
          reuseExistingServer: false,
          gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
          stdout: "ignore",
          stderr: "pipe",
        },
        {
          command: `npm run build && npx next start -p ${WEB_PORT}`,
          url: `http://127.0.0.1:${WEB_PORT}`,
          timeout: 300_000,
          reuseExistingServer: false,
          env: { API_URL: `http://127.0.0.1:${API_PORT}` },
          stdout: "ignore",
          stderr: "pipe",
        },
      ],
});
