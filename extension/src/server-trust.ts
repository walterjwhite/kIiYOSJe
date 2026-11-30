/**
 * Where the bearer token may go. Pure — no vscode import — so the rule is
 * unit-tested in server-trust.test.ts.
 *
 * The token authenticates every request the extension makes. `mind.serverUrl`
 * can be set at workspace scope, and a committed `.vscode/settings.json` is
 * repository-controlled — so a workspace value must never choose where
 * credentials are sent. Loopback is always safe (it is this machine); global
 * (user) settings and `setServerOverride` are the operator's own choice.
 */

export const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname);
}

export function isLoopbackUrl(url: string): boolean {
  try {
    return isLoopbackHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Which configuration source produced the effective server URL. */
export type ServerSource = "override" | "workspace" | "other";

/**
 * Whether a request to `url` may carry the bearer token. Loopback always
 * may; a workspace-sourced URL may not (requests still go out — the server
 * answers 401, which surfaces honestly). `override` is the demo director's
 * sample server and `other` covers global settings and the built-in default.
 */
export function tokenAllowed(url: string, source: ServerSource): boolean {
  return source !== "workspace" || isLoopbackUrl(url);
}
