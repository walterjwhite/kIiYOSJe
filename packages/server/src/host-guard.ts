/**
 * Refuses requests that did not come from a program the operator runs.
 *
 * Localhost is not a trust boundary (`security.md` rule 1): any web page open in the
 * operator's browser can send requests to 127.0.0.1. The bearer token is the real
 * protection. This guard closes two ways around it:
 *
 *   Host    DNS rebinding makes a hostile page's own domain resolve to 127.0.0.1, so
 *           the browser sends the page's name as `Host`. Only `localhost`, an IP
 *           address (a name cannot be rebound to an IP literal), and names the operator
 *           lists in MIND_ALLOWED_HOSTS are accepted.
 *   Origin  A browser sends `Origin` on cross-origin and on most non-GET requests. The
 *           editor extension, the CLI, and the Android app are not browsers and send none,
 *           so any `Origin` is refused unless the operator lists it in
 *           MIND_ALLOWED_ORIGINS.
 *
 * No CORS headers are ever sent, so a page cannot read a response either.
 * Neither header value is logged: both come from the request.
 */

import { createMiddleware } from "hono/factory";

/** `localhost`, `127.0.0.1`, and `[::1]` always; other names only when the operator lists them. */
function isIpLiteral(host: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  // A bracketed IPv6 address, as it appears in a URL host.
  return host.startsWith("[") && host.endsWith("]");
}

function list(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s !== ""),
  );
}

export function hostAllowed(hostname: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (isIpLiteral(host)) return true;
  return list(env["MIND_ALLOWED_HOSTS"]).has(host);
}

/** A request with no Origin is not from a browser page. One with an Origin must be listed. */
export function originAllowed(
  origin: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (origin === undefined) return true;
  return list(env["MIND_ALLOWED_ORIGINS"]).has(origin.toLowerCase());
}

export function hostGuard() {
  return createMiddleware(async (c, next) => {
    let hostname: string;
    try {
      // The server builds the request URL from the Host header, so this is the name the client used.
      hostname = new URL(c.req.url).hostname;
    } catch {
      return c.json({ error: "Bad request" }, 400);
    }
    if (!hostAllowed(hostname)) {
      return c.json({ error: "Host not allowed" }, 403);
    }
    if (!originAllowed(c.req.header("Origin"))) {
      return c.json({ error: "Origin not allowed" }, 403);
    }
    await next();
  });
}
