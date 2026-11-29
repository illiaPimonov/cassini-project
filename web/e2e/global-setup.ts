import { execFileSync } from "node:child_process";
import path from "node:path";

/**
 * Local run only: loads the ten Crimea scenarios into the throwaway API of e2e/backend.sh with the sentinel-demo
 * command (sentinel-demo/.venv, collector/.venv). The tests themselves only read.
 * Against a running stack (E2E_BASE_URL) nothing is written: the stack must already hold the demo.
 */
export default function globalSetup() {
  if (process.env.E2E_BASE_URL) return;
  const root = path.join(import.meta.dirname, "..", "..");
  const apiUrl = `http://127.0.0.1:${process.env.E2E_API_PORT ?? "58180"}`;
  execFileSync(path.join(root, "sentinel-demo", ".venv", "bin", "python"), ["-m", "sentinel_demo", "run"], {
    cwd: path.join(root, "sentinel-demo"),
    env: {
      ...process.env,
      API_URL: apiUrl,
      SENTINEL_COLLECTOR: `${path.join(root, "collector", ".venv", "bin", "python")} -m cassini_collector`,
      SENTINEL_COLLECTOR_CWD: path.join(root, "collector"),
    },
    stdio: ["ignore", "ignore", "inherit"],
    timeout: 600_000,
  });
}
