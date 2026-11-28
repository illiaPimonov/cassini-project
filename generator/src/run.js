import { buildDay, chunk } from "./session.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(fetch, method, url, body) {
  const response = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) {
    let detail = text;
    try {
      detail = JSON.parse(text).detail ?? text;
    } catch {
      // keep raw text
    }
    throw new Error(`${method} ${new URL(url).pathname} failed with ${response.status}: ${detail}`);
  }
  return { status: response.status, body: text ? JSON.parse(text) : undefined };
}

async function waitForApi(fetch, apiUrl, { retryMs, attempts, logger }) {
  for (let i = 1; i <= attempts; i++) {
    try {
      const response = await fetch(`${apiUrl}/health/ready`);
      if (response.ok) return;
    } catch {
      // not reachable yet
    }
    if (i === 1) logger.log(`Waiting for ${apiUrl}/health/ready ...`);
    await sleep(retryMs);
  }
  throw new Error(`API at ${apiUrl} did not become ready.`);
}

/**
 * Creates (or re-uses) the demo session, replays the day in batches and closes the session.
 * Observation times stay as generated; `delayMs` only slows the replay down.
 */
export async function run({
  apiUrl,
  sessionId,
  day,
  batchSize = 96,
  delayMs = 0,
  readyRetryMs = 2000,
  readyAttempts = 90,
  fetch = globalThis.fetch,
  logger = console,
}) {
  const base = apiUrl.replace(/\/+$/, "");
  const { session, readings, endedAt } = buildDay({ sessionId, day });

  await waitForApi(fetch, base, { retryMs: readyRetryMs, attempts: readyAttempts, logger });

  const created = await call(fetch, "POST", `${base}/sessions`, session);
  logger.log(`Session ${session.id} ${created.status === 201 ? "created" : "already exists"} (start ${session.startedAt}).`);

  let accepted = 0;
  let duplicates = 0;
  const batches = chunk(readings, batchSize);
  for (const [i, batch] of batches.entries()) {
    if (i > 0 && delayMs > 0) await sleep(delayMs);
    const { body } = await call(fetch, "POST", `${base}/sessions/${session.id}/readings`, { readings: batch });
    accepted += body.accepted;
    duplicates += body.duplicates;
    logger.log(
      `Batch ${i + 1}/${batches.length}: sequences ${batch[0].sequence}-${batch.at(-1).sequence}, ` +
        `accepted ${body.accepted}, duplicates ${body.duplicates}.`,
    );
  }

  await call(fetch, "PATCH", `${base}/sessions/${session.id}`, { endedAt });
  logger.log(`Session closed at ${endedAt}. Total: ${readings.length} readings, ${accepted} accepted, ${duplicates} duplicates.`);

  return { sessionId: session.id, readings: readings.length, accepted, duplicates };
}
