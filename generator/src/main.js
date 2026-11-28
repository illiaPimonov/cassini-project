import { run } from "./run.js";

const env = process.env;

try {
  await run({
    apiUrl: env.API_URL ?? "http://api:8080",
    sessionId: env.SESSION_ID ?? "d3e0c001-0000-4000-8000-000000000001",
    day: env.DEMO_DAY ?? "2026-03-01",
    batchSize: Number(env.BATCH_SIZE ?? 96),
    delayMs: Number(env.REPLAY_DELAY_MS ?? 0),
  });
} catch (error) {
  console.error(`Generator failed: ${error.message}`);
  process.exit(1);
}
