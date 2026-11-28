const FORWARDED_REQUEST_HEADERS = ["content-type", "accept"];
const FORWARDED_RESPONSE_HEADERS = ["content-type", "cache-control"];

const problem = (status: number, title: string, detail: string) =>
  new Response(JSON.stringify({ title, status, detail }), {
    status,
    headers: { "content-type": "application/problem+json" },
  });

/** Write routes for the collector only (inside the Compose network); never reachable from the browser. */
const BLOCKED_PREFIXES = ["ingest"];

/** ASP.NET Core routes are case-insensitive, so the check is too; empty segments are skipped like the router does. */
export const isBlockedPath = (path: string[]) =>
  BLOCKED_PREFIXES.includes(path.find((segment) => segment !== "")?.toLowerCase() ?? "");

/**
 * Forwards a browser request for /api/<path> to the backend at `apiUrl`.
 * The API URL is resolved at request time (not build time) so one image works in any environment.
 * The incoming abort signal is passed on, so a request cancelled by the browser is cancelled upstream too.
 */
export async function proxyToApi(req: Request, path: string[], apiUrl: string): Promise<Response> {
  if (path.some((segment) => segment === "." || segment === "..") || isBlockedPath(path)) {
    return problem(404, "Not Found", "Unknown API route.");
  }

  const base = apiUrl.replace(/\/+$/, "");
  const target = `${base}/${path.map(encodeURIComponent).join("/")}${new URL(req.url).search}`;

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? await req.arrayBuffer() : undefined,
      signal: req.signal,
      cache: "no-store",
      redirect: "manual",
    });
  } catch (e) {
    if (req.signal.aborted) return new Response(null, { status: 499 });
    console.error(`API proxy: ${req.method} ${target} failed`, e);
    return problem(502, "Bad Gateway", "The API is unavailable. Try again in a moment.");
  }

  const responseHeaders = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  const location = upstream.headers.get("location");
  if (location) responseHeaders.set("location", location.startsWith("/") ? `/api${location}` : location);

  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}
