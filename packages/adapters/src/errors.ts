/**
 * Shared adapter error. Adapters throw this when credentials are missing so the
 * server can report "not configured" without a stack trace, and a single source
 * failing never stops the others from starting.
 */

export class AdapterNotConfiguredError extends Error {
  constructor(
    readonly adapter: string,
    readonly missing: string,
  ) {
    super(`${adapter}: not configured (${missing})`);
    this.name = "AdapterNotConfiguredError";
  }
}

export function isNotConfigured(err: unknown): err is AdapterNotConfiguredError {
  return err instanceof AdapterNotConfiguredError;
}

/** What a failed poll means for the adapter. Reasons are fixed text: no addresses, subjects, or tokens. */
export type PollFailure =
  | { readonly kind: "not_configured"; readonly reason: string }
  /** The provider turned the credentials down: a call was made, so it is retried with backoff. */
  | { readonly kind: "rejected"; readonly reason: string }
  | { readonly kind: "rate_limited"; readonly reason: string; readonly retryAfterMs: number }
  | { readonly kind: "failing"; readonly reason: string };

const DEFAULT_RETRY_AFTER_SECONDS = 60;

/** The HTTP status an error carries, from `HttpError.status` or a client's `statusCode`/`status`. */
function statusOf(err: unknown): number | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const fields = err as { status?: unknown; statusCode?: unknown };
  const value = typeof fields.status === "number" ? fields.status : fields.statusCode;
  return typeof value === "number" ? value : undefined;
}

function retryAfterOf(err: unknown): number | undefined {
  const value = (err as { retryAfterSeconds?: unknown } | null)?.retryAfterSeconds;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** A refresh token the provider no longer accepts (`invalid_grant`) comes back as a 400 with that body. */
function isRevokedGrant(err: unknown): boolean {
  const body = (err as { body?: unknown } | null)?.body;
  return statusOf(err) === 400 && typeof body === "string" && body.includes("invalid_grant");
}

/**
 * A 403 that is a rate limit, not a refusal: Google answers `userRateLimitExceeded` or
 * `rateLimitExceeded`, GitHub a secondary rate limit, often with a Retry-After.
 */
function isRateLimit403(err: unknown): boolean {
  if (statusOf(err) !== 403) return false;
  if (retryAfterOf(err) !== undefined) return true;
  const body = (err as { body?: unknown } | null)?.body;
  return typeof body === "string" && /rate ?limit|ratelimitexceeded|quota/i.test(body);
}

export function classifyPollFailure(err: unknown): PollFailure {
  if (isNotConfigured(err)) {
    return { kind: "not_configured", reason: "credentials are missing or were rejected" };
  }
  const status = statusOf(err);
  if (isRateLimit403(err)) {
    return {
      kind: "rate_limited",
      reason: "the provider is rate limiting",
      retryAfterMs: (retryAfterOf(err) ?? DEFAULT_RETRY_AFTER_SECONDS) * 1000,
    };
  }
  if (status === 401 || status === 403 || isRevokedGrant(err)) {
    return { kind: "rejected", reason: "the provider rejected the credentials" };
  }
  if (status === 429) {
    return {
      kind: "rate_limited",
      reason: "the provider is rate limiting",
      retryAfterMs: (retryAfterOf(err) ?? DEFAULT_RETRY_AFTER_SECONDS) * 1000,
    };
  }
  if (status !== undefined)
    return { kind: "failing", reason: `the provider answered HTTP ${status}` };
  const name = err instanceof Error ? err.name : "unknown";
  return { kind: "failing", reason: `the request failed (${name})` };
}
