import { createLatestRequest } from "./latestRequest";

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("createLatestRequest", () => {
  it("aborts the previous request when a new one starts", async () => {
    const latest = createLatestRequest();
    const signals: AbortSignal[] = [];
    const first = deferred<string>();

    const p1 = latest.run((signal) => {
      signals.push(signal);
      return first.promise;
    });
    const p2 = latest.run(async (signal) => {
      signals.push(signal);
      return "second";
    });

    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    first.resolve("first");
    await expect(p1).resolves.toEqual({ status: "aborted" });
    await expect(p2).resolves.toEqual({ status: "ok", value: "second" });
  });

  it("never reports a stale response even if it resolves after the newer one", async () => {
    const latest = createLatestRequest();
    const slow = deferred<string>();
    const p1 = latest.run(() => slow.promise);
    const p2 = latest.run(async () => "fresh");

    await expect(p2).resolves.toEqual({ status: "ok", value: "fresh" });
    slow.resolve("stale");
    await expect(p1).resolves.toEqual({ status: "aborted" });
  });

  it("maps an AbortError thrown by fetch to aborted", async () => {
    const latest = createLatestRequest();
    const p1 = latest.run(
      (signal) =>
        new Promise<string>((_, reject) =>
          signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))),
        ),
    );
    void latest.run(async () => "x");

    await expect(p1).resolves.toEqual({ status: "aborted" });
  });

  it("propagates real errors of the current request", async () => {
    const latest = createLatestRequest();

    await expect(latest.run(async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
  });

  it("abort() cancels the in-flight request", async () => {
    const latest = createLatestRequest();
    let seen: AbortSignal | undefined;
    const p = latest.run((signal) => {
      seen = signal;
      return new Promise<string>(() => {});
    });

    latest.abort();

    expect(seen?.aborted).toBe(true);
    await expect(p).resolves.toEqual({ status: "aborted" });
  });
});
