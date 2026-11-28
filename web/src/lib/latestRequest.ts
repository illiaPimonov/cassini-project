export type LatestResult<T> = { status: "ok"; value: T } | { status: "aborted" };

const ABORTED = Symbol("aborted");

const isAbortError = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/**
 * Keeps only the most recent request alive: starting a new one aborts the previous,
 * and a response that arrives after it was superseded is reported as "aborted"
 * so an old layer never replaces the current one.
 */
export function createLatestRequest() {
  let current: AbortController | null = null;

  return {
    async run<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<LatestResult<T>> {
      current?.abort();
      const controller = new AbortController();
      current = controller;
      // Settles as soon as the request is aborted, even if `fn` ignores the signal.
      const aborted = new Promise<typeof ABORTED>((resolve) =>
        controller.signal.addEventListener("abort", () => resolve(ABORTED), { once: true }),
      );
      try {
        const value = await Promise.race([fn(controller.signal), aborted]);
        if (value === ABORTED) return { status: "aborted" };
        return controller.signal.aborted ? { status: "aborted" } : { status: "ok", value: value as T };
      } catch (e) {
        if (controller.signal.aborted || isAbortError(e)) return { status: "aborted" };
        throw e;
      } finally {
        if (current === controller) current = null;
      }
    },

    abort() {
      current?.abort();
      current = null;
    },
  };
}
