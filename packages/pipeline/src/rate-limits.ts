/**
 * Per-provider rate limits: a static table plus whatever the provider tells
 * us on the wire.
 *
 * Three layers (`.kiro/specs` issue #102):
 *
 * 1. **Static table** — documented free-tier limits where published
 *    (`PROVIDER_RATE_LIMITS`), conservative estimates where not. This is the
 *    only source for providers that expose no rate-limit headers (Google's
 *    Gemini API), so their quota is managed entirely on our side.
 * 2. **Header capture** — OpenAI-compatible providers (OpenRouter, Groq,
 *    Cerebras, DeepSeek, custom gateways) return `x-ratelimit-*` headers.
 *    `observeRateLimitHeaders` records the requests dimension of the latest
 *    response; `rateLimitSnapshot` exposes it for the model trace.
 * 3. **Adaptive gate** — `providerGate` combines the table with the latest
 *    observation: as the provider's window drains the effective requests-per-
 *    minute tightens, an exhausted window pauses calls until reset, and
 *    `dailyLimitReached` trips a per-day cap before the provider 429s us.
 *
 * `resilience.yml` stays the operator override: the queue's configured
 * `maxPerMinute` is a ceiling these provider limits can only tighten, never
 * loosen.
 */

import { aiBaseUrl, aiProvider } from "@mind/core";

export interface ProviderRateLimit {
  /** Documented or estimated requests per minute. Undefined = no provider cap. */
  readonly requestsPerMinute?: number;
  /** Documented or estimated requests per day. Undefined = no daily cap. */
  readonly requestsPerDay?: number;
  /** Whether the provider is expected to send x-ratelimit-* headers. */
  readonly rateLimitHeaders: boolean;
}

/**
 * Static per-provider limits. Values are the published free-tier numbers where
 * they exist and conservative estimates elsewhere — free tiers change often,
 * so treat these as ceilings to tighten, not promises. Keyed by provider name;
 * `openai-compatible` is keyed by host instead (see `rateLimitKeyFor`).
 */
export const PROVIDER_RATE_LIMITS: Record<string, ProviderRateLimit> = {
  // Groq publishes 30 rpm / 1,000 rpd / 200k tokens/day per free-tier model.
  groq: { requestsPerMinute: 30, requestsPerDay: 1_000, rateLimitHeaders: true },
  // Cerebras trial limits vary by model (5 rpm on the largest, ~300 on others);
  // 30 rpm is a conservative middle. Daily cap unpublished.
  cerebras: { requestsPerMinute: 30, rateLimitHeaders: true },
  // DeepSeek is prepaid; limits are generous and unpublished. Headers unverified.
  deepseek: { rateLimitHeaders: true },
  // OpenRouter :free variants: 20 rpm, 50 rpd (1,000 after a $10 top-up).
  "openrouter.ai": { requestsPerMinute: 20, requestsPerDay: 50, rateLimitHeaders: true },
  // Google publishes no rate-limit headers; AI Studio free-tier quotas are
  // per-model per-day and shown only in the console. 15 rpm is a conservative
  // estimate for flash-class models — tighten if 429s appear.
  google: { requestsPerMinute: 15, rateLimitHeaders: false },
};

/** Providers whose transport is expected to emit x-ratelimit-* headers. */
const HEADER_PROVIDERS = new Set(["groq", "cerebras", "deepseek", "openai-compatible"]);

/** True when the provider's HTTP transport should wrap fetch to observe headers. */
export function providerExpectsRateLimitHeaders(provider: string): boolean {
  return HEADER_PROVIDERS.has(provider);
}

/**
 * The tracker key for a provider. Named providers key on their name;
 * `openai-compatible` keys on the base URL's host so different gateways don't
 * share one quota (openrouter.ai gets its own table entry).
 */
export function rateLimitKeyFor(provider: string, baseURL?: string): string {
  if (provider !== "openai-compatible" || !baseURL) return provider;
  try {
    return new URL(baseURL).host;
  } catch {
    return provider;
  }
}

interface Observation {
  limit?: number;
  remaining?: number;
  /** Epoch ms when the provider's window resets. */
  resetAt?: number;
}

interface DailyCount {
  /** UTC day (yyyy-mm-dd) the count belongs to. */
  day: string;
  count: number;
}

const observations = new Map<string, Observation>();
const dailyCounts = new Map<string, DailyCount>();

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Parse a reset value: seconds, a duration ("20s", "500ms", "1m"), or a date. */
function parseResetMs(raw: string, now: number): number | undefined {
  const value = raw.trim();
  if (value === "") return undefined;
  if (/^\d+(\.\d+)?$/.test(value)) return now + Number(value) * 1000;
  const dur = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(value);
  if (dur) {
    const n = Number(dur[1]);
    const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[dur[2] as "ms" | "s" | "m" | "h"];
    return now + n * unit;
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : date;
}

function pick(headers: Headers, pattern: RegExp): string | undefined {
  for (const [name, value] of headers.entries()) {
    if (/ratelimit/i.test(name) && /request/i.test(name) && pattern.test(name)) return value;
  }
  return undefined;
}

/**
 * Record the requests dimension of a response's rate-limit headers. Anything
 * unrecognised is ignored; a response with no requests-dimension headers leaves
 * the previous observation untouched.
 */
export function observeRateLimitHeaders(key: string, headers: Headers): void {
  const now = Date.now();
  const limit = pick(headers, /limit/);
  const remaining = pick(headers, /remaining/);
  const reset = pick(headers, /reset/);
  if (limit === undefined && remaining === undefined && reset === undefined) return;

  const obs = observations.get(key) ?? {};
  const next: Observation = { ...obs };
  const num = (v: string | undefined) => {
    if (v === undefined) return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const limitN = num(limit);
  const remainingN = num(remaining);
  if (limitN !== undefined) next.limit = limitN;
  if (remainingN !== undefined) next.remaining = remainingN;
  if (reset !== undefined) {
    const resetAt = parseResetMs(reset, now);
    if (resetAt !== undefined) next.resetAt = resetAt;
  }
  observations.set(key, next);
}

/** The latest observed rate-limit state for a provider key, for the model trace. */
export function rateLimitSnapshot(
  key: string,
): { limit?: number; remaining?: number; resetAt?: number } | undefined {
  const obs = observations.get(key);
  if (!obs) return undefined;
  return {
    ...(obs.limit !== undefined ? { limit: obs.limit } : {}),
    ...(obs.remaining !== undefined ? { remaining: obs.remaining } : {}),
    ...(obs.resetAt !== undefined ? { resetAt: obs.resetAt } : {}),
  };
}

/** Count one attempted model call against the provider's daily cap. */
export function noteModelCall(key: string): void {
  const day = todayUtc();
  const entry = dailyCounts.get(key);
  if (!entry || entry.day !== day) {
    dailyCounts.set(key, { day, count: 1 });
    return;
  }
  entry.count += 1;
}

/** The provider's requests-per-day cap from the static table, if any. */
function dailyCap(key: string): number | undefined {
  return PROVIDER_RATE_LIMITS[key]?.requestsPerDay;
}

/** True once today's calls reach the static table's daily cap. */
export function dailyLimitReached(key: string): boolean {
  const cap = dailyCap(key);
  if (cap === undefined) return false;
  const entry = dailyCounts.get(key);
  return entry !== undefined && entry.day === todayUtc() && entry.count >= cap;
}

/**
 * The provider's effective requests-per-minute right now: the static table
 * value tightened by the observed window (remaining calls over time left,
 * with a 10% safety margin). Undefined means no provider-level cap.
 */
export function providerRequestsPerMinute(key: string): number | undefined {
  const gate = providerGate(key);
  if (gate.pauseMs > 0) return undefined; // paused, not rate-limited
  return gate.requestsPerMinute;
}

export interface ProviderGate {
  /** Milliseconds new calls should wait before trying this provider. */
  readonly pauseMs: number;
  /** Effective requests per minute, or undefined when uncapped. */
  readonly requestsPerMinute?: number;
}

/**
 * The adaptive gate for one provider key: static table ∩ observed window.
 * An exhausted or nearly-exhausted window becomes a pause until reset rather
 * than a tiny rpm, so calls don't trickle into a hard wall.
 */
export function providerGate(key: string): ProviderGate {
  const now = Date.now();
  const table = PROVIDER_RATE_LIMITS[key];
  const obs = observations.get(key);

  let pauseMs = 0;
  let windowRpm: number | undefined;
  if (obs?.resetAt !== undefined && obs.resetAt > now && obs.remaining !== undefined) {
    const minutesLeft = (obs.resetAt - now) / 60_000;
    if (obs.remaining <= 0) {
      pauseMs = obs.resetAt - now;
    } else {
      windowRpm = (obs.remaining / Math.max(minutesLeft, 0.05)) * 0.9;
      if (windowRpm < 1) pauseMs = obs.resetAt - now;
    }
  }

  const rpm =
    table?.requestsPerMinute === undefined
      ? windowRpm
      : windowRpm === undefined
        ? table.requestsPerMinute
        : Math.min(table.requestsPerMinute, windowRpm);

  return {
    pauseMs,
    ...(rpm !== undefined && rpm > 0 ? { requestsPerMinute: rpm } : {}),
  };
}

/**
 * The rate-limit key for the currently configured provider — what the queue,
 * the daily counter, and the header observer all agree on. `openai-compatible`
 * resolves to the base URL's host; a missing base URL falls back to the
 * provider name.
 */
export function currentRateLimitKey(): string {
  const provider = aiProvider();
  if (provider !== "openai-compatible") return provider;
  try {
    return rateLimitKeyFor(provider, aiBaseUrl());
  } catch {
    return provider;
  }
}

/** For tests: forget all observations and daily counts. */
export function resetRateLimits(): void {
  observations.clear();
  dailyCounts.clear();
}
