import { defineConfig, devices } from "@playwright/test";

/**
 * Local run (default): starts a throwaway PostGIS + API (e2e/backend.sh) and `next start`.
 * Against a running stack (e.g. Docker Compose): E2E_BASE_URL=http://localhost:3000 npx playwright test
 */
const external = process.env.E2E_BASE_URL;
const API_PORT = process.env.E2E_API_PORT ?? "58180";
const WEB_PORT = process.env.E2E_WEB_PORT ?? "3100";

export default defineConfig({
  testDir: "./e2e",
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
