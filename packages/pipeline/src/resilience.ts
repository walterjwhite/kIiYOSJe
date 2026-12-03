/**
 * Protects model calls from a slow or failing provider, using `cockatiel` (MIT).
 *
 * Per call, outermost first: retry with exponential backoff and jitter, a
 * circuit breaker, the shared call queue (call-queue.ts: calls at once, calls
 * per minute, operator work first), and a timeout that aborts the request. The
 * timeout starts when the call leaves the queue, so waiting does not count. The
 * numbers come from `resilience.yml` (`@mind/core` resilience-settings.ts). One
 * policy instance and one queue are shared by every model call in the process,
 * so the breaker and the limits see all of them. Changing the settings builds a
 * fresh policy on the next call; calls already waiting keep their place.
 *
 * What fails: a timeout, HTTP 408, 409, 429 and 5xx, and a dropped connection are
 * retried. A 429 also pauses every new call for the provider's `retry-after`
 * (or the first retry delay when there is none). If that pause is longer than a
 * minute the call is not kept waiting: it fails with `rate_limited` and the
 * signal is deferred (deferred-retry.ts). A bad request, bad credentials, or an
 * answer that is not valid structure are not retried, because asking again does
 * not change them. When the breaker is open, or too many calls are already
 * waiting, the call fails at once with a `ModelUnavailableError`. Callers treat
 * that like any model failure: the signal is held for the operator, never absorbed.
 */

import type { ResilienceSettings } from "@mind/core";
import { resilienceSettings } from "@mind/core";
import {
  type CircuitBreakerPolicy,
  CircuitState,
  ConsecutiveBreaker,
  circuitBreaker,
  ExponentialBackoff,
  handleWhen,
  type IPolicy,
  isBrokenCircuitError,
  isTaskCancelledError,
  retry,
  type TimeoutPolicy,
  TimeoutStrategy,
  timeout,
  wrap,
} from "cockatiel";
import { CallQueue, CallQueueFullError, currentPriority } from "./call-queue.js";
import {
  currentRateLimitKey,
  dailyLimitReached,
  noteModelCall,
  providerGate,
  providerRequestsPerMinute,
} from "./rate-limits.js";

/** A provider pause longer than this defers the call instead of holding it. */
const MAX_PAUSE_WAIT_MS = 60_000;
/** The longest pause a `retry-after` may set, so a bad header cannot stop calls for a day. */
const MAX_PAUSE_MS = 15 * 60_000;

export class ModelUnavailableError extends Error {
  constructor(
    readonly code: "circuit_open" | "queue_full" | "timeout" | "rate_limited",
    message: string,
  ) {
    super(message);
    this.name = "ModelUnavailableError";
  }
}

const RETRYABLE_STATUS = new Set([408, 409, 429]);
const RETRYABLE_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "ENOTFOUND",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);

/** True for a failure that asking again could fix. Reads fields, never the message text of a prompt. */
export function isRetryableModelError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err instanceof ModelUnavailableError) return err.code === "timeout";
  const e = err as Error & {
    statusCode?: unknown;
    isRetryable?: unknown;
    cause?: { code?: unknown };
    code?: unknown;
  };
  if (e.isRetryable === true) return true;
  if (typeof e.statusCode === "number") {
    return RETRYABLE_STATUS.has(e.statusCode) || e.statusCode >= 500;
  }
  if (e.name === "TimeoutError" || e.name === "AbortError") return true;
  const code = e.cause?.code ?? e.code;
  if (typeof code === "string" && RETRYABLE_CODES.has(code)) return true;
  // An agent over stdio reports its own timeouts and exits as plain errors.
  return /timed out|timeout|exited|ECONNRESET/i.test(e.message) && !(err instanceof SyntaxError);
}

interface Built {
  readonly key: string;
  readonly policy: IPolicy;
  readonly breaker: CircuitBreakerPolicy;
  readonly limit: TimeoutPolicy;
}

let current: Built | undefined;
let queue = new CallQueue({ maxConcurrent: 1, maxPerMinute: 0 });

function build(settings: ResilienceSettings): Built {
  const handle = handleWhen(isRetryableModelError);
  const retryPolicy = retry(handle, {
    maxAttempts: settings.retries,
    backoff: new ExponentialBackoff({
      initialDelay: settings.retryDelayMs,
      maxDelay: Math.max(settings.retryDelayMs, 30_000),
    }),
  });
  const breaker = circuitBreaker(handle, {
    halfOpenAfter: settings.breakerResetSeconds * 1000,
    breaker: new ConsecutiveBreaker(settings.breakerFailures),
  });
  const limit = timeout(settings.timeoutSeconds * 1000, TimeoutStrategy.Aggressive);
  return {
    key: JSON.stringify(settings),
    policy: wrap(retryPolicy, breaker),
    breaker,
    limit,
  };
}

function policyFor(settings: ResilienceSettings): Built {
  if (!current || current.key !== JSON.stringify(settings)) current = build(settings);
  queue.configure({
    maxConcurrent: settings.maxConcurrent,
    maxPerMinute: settings.maxPerMinute,
    providerRate: providerRequestsPerMinute,
  });
  return current;
}

/**
 * How long a failure asks every call to wait: the `retry-after` of a 429 (in
 * seconds or as an HTTP date), else `fallbackMs`. Null for anything that is
 * not a rate limit. Capped, so a bad header cannot stop calls for a day.
 */
export function rateLimitPauseMs(err: unknown, fallbackMs: number): number | null {
  if (!(err instanceof Error)) return null;
  const e = err as Error & { statusCode?: unknown; responseHeaders?: unknown };
  if (e.statusCode !== 429) return null;
  const headers =
    typeof e.responseHeaders === "object" && e.responseHeaders !== null
      ? (e.responseHeaders as Record<string, unknown>)
      : {};
  const raw = headers["retry-after"] ?? headers["Retry-After"];
  let ms: number | null = null;
  if (typeof raw === "string" && raw.trim() !== "") {
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) ms = seconds * 1000;
    else {
      const date = Date.parse(raw);
      if (!Number.isNaN(date)) ms = Math.max(0, date - Date.now());
    }
  }
  return Math.min(ms ?? fallbackMs, MAX_PAUSE_MS);
}

/**
 * Run one model call under the policy. `call` receives an AbortSignal that fires
 * on timeout; hand it to the HTTP request so the work actually stops. The call
 * waits its turn in the shared queue at the priority of the current async
 * context (`asInteractive` in call-queue.ts). `timeoutOverrideMs` exists for tests.
 */
export async function withResilience<T>(
  call: (signal: AbortSignal) => Promise<T>,
  settings: ResilienceSettings = resilienceSettings(),
  timeoutOverrideMs?: number,
): Promise<T> {
  const effective =
    timeoutOverrideMs === undefined
      ? settings
      : { ...settings, timeoutSeconds: timeoutOverrideMs / 1000 };
  const { policy, limit } = policyFor(effective);
  const priority = currentPriority();
  const key = currentRateLimitKey();
  try {
    return await policy.execute(async () => {
      // The provider's own allowance, ahead of the queue: a spent daily cap or
      // an exhausted rate-limit window defers the call like any model failure.
      if (dailyLimitReached(key)) {
        throw new ModelUnavailableError(
          "rate_limited",
          "The model provider's daily limit is used up; this call will be tried later.",
        );
      }
      const gate = providerGate(key);
      if (gate.pauseMs > MAX_PAUSE_WAIT_MS) {
        throw new ModelUnavailableError(
          "rate_limited",
          "The model provider asked mind to slow down, so this call will be tried later.",
        );
      }
      if (gate.pauseMs > 0) queue.pauseForProvider(key, gate.pauseMs);
      if (queue.pausedForMs() > MAX_PAUSE_WAIT_MS) {
        throw new ModelUnavailableError(
          "rate_limited",
          "The model provider asked mind to slow down, so this call will be tried later.",
        );
      }
      return queue.run(priority, () =>
        limit.execute(async ({ signal }) => {
          try {
            noteModelCall(key);
            return await call(signal);
          } catch (err) {
            // The call failed because the timeout aborted it. Say so, whatever the
            // HTTP client chose to throw.
            if (signal.aborted) {
              throw new ModelUnavailableError(
                "timeout",
                "The model call took too long and was stopped.",
              );
            }
            const pause = rateLimitPauseMs(err, effective.retryDelayMs);
            if (pause !== null) queue.pauseFor(pause);
            throw err;
          }
        }),
      );
    });
  } catch (err) {
    if (isBrokenCircuitError(err)) {
      throw new ModelUnavailableError(
        "circuit_open",
        "The model provider kept failing, so calls are paused for a short while.",
      );
    }
    if (err instanceof CallQueueFullError) {
      throw new ModelUnavailableError("queue_full", "Too many model calls are already waiting.");
    }
    if (isTaskCancelledError(err)) {
      throw new ModelUnavailableError("timeout", "The model call took too long and was stopped.");
    }
    throw err;
  }
}

/**
 * Keep this process alive while model calls wait in the shared queue. The
 * queue unrefs its wait timer so a queued call cannot keep a server alive on
 * shutdown; a short-lived CLI (demo seed, eval) has nothing else holding the
 * event loop and exits 13 mid-run once calls start queueing. Call this for
 * the duration of such a run and invoke the returned function when it ends.
 */
export function holdModelCallEventLoop(): () => void {
  return queue.holdEventLoop();
}

export interface ResilienceState {
  readonly circuit: "closed" | "open" | "half-open" | "isolated";
  readonly running: number;
  /** Calls waiting, both priorities. */
  readonly queued: number;
  /** Of those, calls the operator is waiting on. */
  readonly queuedInteractive: number;
  /** Milliseconds left on a pause a provider asked for (429 retry-after). */
  readonly pausedForMs: number;
}

/** For `/health`: whether calls are flowing, paused, or waiting. */
export function resilienceState(
  settings: ResilienceSettings = resilienceSettings(),
): ResilienceState {
  const { breaker } = policyFor(settings);
  const circuit =
    breaker.state === CircuitState.Closed
      ? "closed"
      : breaker.state === CircuitState.Open
        ? "open"
        : breaker.state === CircuitState.HalfOpen
          ? "half-open"
          : "isolated";
  return { circuit, ...queue.state() };
}

/** Forget all state. For tests. */
export function resetResilience(): void {
  current = undefined;
  queue = new CallQueue({ maxConcurrent: 1, maxPerMinute: 0 });
}

/**
 * A log-safe description of a model failure: the error type, HTTP status, and
 * network code, never the message. An AI SDK error carries the request body
 * (which is the prompt, and so the message text) and the response body, so
 * logging the error object would write message content to the log
 * (`observability.md`, `privacy-data.md` rule 3).
 */
export function describeModelError(err: unknown): {
  type: string;
  statusCode?: number;
  code?: string;
} {
  if (!(err instanceof Error)) return { type: typeof err };
  const e = err as Error & { statusCode?: unknown; code?: unknown; cause?: { code?: unknown } };
  const code = typeof e.code === "string" ? e.code : e.cause?.code;
  return {
    type: err.name,
    ...(typeof e.statusCode === "number" ? { statusCode: e.statusCode } : {}),
    ...(typeof code === "string" ? { code } : {}),
    ...(err instanceof ModelUnavailableError ? { code: err.code } : {}),
  };
}

/**
 * The provider could not answer even after the policy's retries (or the circuit
 * is open). The signal is not judged: it is held and tried again later
 * (deferred-retry.ts). `reason` is log-safe: a status, a network code, or a
 * policy code, never message text.
 */
export class ModelDeferral extends Error {
  constructor(readonly reason: string) {
    super(`model unavailable: ${reason}`);
    this.name = "ModelDeferral";
  }
}

/** Short, log-safe reason for a failure that should be retried later, or null if retrying will not help. */
export function deferralReason(err: unknown): string | null {
  if (!(err instanceof ModelUnavailableError) && !isRetryableModelError(err)) return null;
  const d = describeModelError(err);
  if (d.statusCode !== undefined) return `http_${d.statusCode}`;
  return d.code ?? d.type;
}
