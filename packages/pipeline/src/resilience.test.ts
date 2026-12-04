import type { ResilienceSettings } from "@mind/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { asInteractive } from "./call-queue.js";
import { currentRateLimitKey, observeRateLimitHeaders, resetRateLimits } from "./rate-limits.js";
import {
  deferralReason,
  isRetryableModelError,
  ModelUnavailableError,
  resetResilience,
  resilienceState,
  withResilience,
} from "./resilience.js";

const fast: ResilienceSettings = {
  timeoutSeconds: 5,
  retries: 2,
  retryDelayMs: 100,
  breakerFailures: 3,
  breakerResetSeconds: 5,
  maxConcurrent: 2,
  maxPerMinute: 0,
};

afterEach(() => {
  vi.useRealTimers();
  resetResilience();
  resetRateLimits();
});

const transient = () => Object.assign(new Error("server error"), { statusCode: 503 });

describe("isRetryableModelError", () => {
  it("retries a rate limit, a server error, a timeout, and a dropped connection", () => {
    expect(isRetryableModelError(Object.assign(new Error("x"), { statusCode: 429 }))).toBe(true);
    expect(isRetryableModelError(Object.assign(new Error("x"), { statusCode: 500 }))).toBe(true);
    expect(isRetryableModelError(Object.assign(new Error("x"), { isRetryable: true }))).toBe(true);
    expect(isRetryableModelError(Object.assign(new Error("x"), { name: "TimeoutError" }))).toBe(
      true,
    );
    const refused = new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    expect(isRetryableModelError(refused)).toBe(true);
  });

  it("does not retry a bad request, bad credentials, or an invalid answer", () => {
    expect(isRetryableModelError(Object.assign(new Error("x"), { statusCode: 400 }))).toBe(false);
    expect(isRetryableModelError(Object.assign(new Error("x"), { statusCode: 401 }))).toBe(false);
    expect(isRetryableModelError(new SyntaxError("Unexpected token"))).toBe(false);
    expect(isRetryableModelError("boom")).toBe(false);
  });
});

describe("withResilience", () => {
  it("returns the result of a call that works", async () => {
    expect(await withResilience(async () => 42, fast)).toBe(42);
  });

  it("retries a transient failure and then succeeds", async () => {
    let calls = 0;
    const result = await withResilience(async () => {
      calls++;
      if (calls < 3) throw transient();
      return "ok";
    }, fast);
    expect(result).toBe("ok");
    expect(calls).toBe(3);
  });

  it("gives up after the configured retries and rethrows the last error", async () => {
    let calls = 0;
    await expect(
      withResilience(
        async () => {
          calls++;
          throw transient();
        },
        { ...fast, retries: 1, breakerFailures: 50 },
      ),
    ).rejects.toThrow("server error");
    expect(calls).toBe(2);
  });

  it("does not retry an error that retrying cannot fix", async () => {
    let calls = 0;
    await expect(
      withResilience(async () => {
        calls++;
        throw new SyntaxError("bad json");
      }, fast),
    ).rejects.toThrow("bad json");
    expect(calls).toBe(1);
  });

  it("aborts a call that outlives the timeout and hands the signal to the call", async () => {
    let aborted = false;
    const run = withResilience(
      (signal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          });
        }),
      { ...fast, timeoutSeconds: 5, retries: 0 },
      50,
    );
    await expect(run).rejects.toBeInstanceOf(ModelUnavailableError);
    expect(aborted).toBe(true);
  });

  it("opens the breaker after consecutive failures and then fails at once", async () => {
    const settings = { ...fast, retries: 0, breakerFailures: 3 };
    let calls = 0;
    const failing = async () => {
      calls++;
      throw transient();
    };
    for (let i = 0; i < 3; i++) await expect(withResilience(failing, settings)).rejects.toThrow();
    expect(resilienceState(settings).circuit).toBe("open");

    const before = calls;
    const refused = withResilience(failing, settings);
    await expect(refused).rejects.toBeInstanceOf(ModelUnavailableError);
    await expect(refused).rejects.toMatchObject({ code: "circuit_open" });
    expect(calls).toBe(before);
  });

  it("limits how many calls run at once", async () => {
    const settings = { ...fast, maxConcurrent: 2 };
    let running = 0;
    let peak = 0;
    const call = async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 20));
      running--;
      return "done";
    };
    const results = await Promise.all(
      Array.from({ length: 6 }, () => withResilience(call, settings)),
    );
    expect(results).toEqual(Array(6).fill("done"));
    expect(peak).toBe(2);
  });

  it("applies new settings on the next call without a restart", async () => {
    let calls = 0;
    const failing = async () => {
      calls++;
      throw transient();
    };
    await expect(withResilience(failing, { ...fast, retries: 0 })).rejects.toThrow();
    expect(calls).toBe(1);
    await expect(
      withResilience(failing, { ...fast, retries: 1, breakerFailures: 50 }),
    ).rejects.toThrow();
    expect(calls).toBe(3);
  });

  it("runs one call at a time with the default settings", async () => {
    const settings = { ...fast, maxConcurrent: 1 };
    let running = 0;
    let peak = 0;
    const call = async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
    };
    await Promise.all(Array.from({ length: 4 }, () => withResilience(call, settings)));
    expect(peak).toBe(1);
  });

  it("starts operator work before queued background work", async () => {
    const settings = { ...fast, maxConcurrent: 1 };
    const order: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    const first = withResilience(async () => {
      await held;
      order.push("signal-1");
    }, settings);
    const second = withResilience(async () => {
      order.push("signal-2");
    }, settings);
    const operator = asInteractive(() =>
      withResilience(async () => {
        order.push("operator");
      }, settings),
    );
    await new Promise((r) => setImmediate(r));
    expect(resilienceState(settings)).toMatchObject({
      running: 1,
      queued: 2,
      queuedInteractive: 1,
    });
    release();
    await Promise.all([first, second, operator]);
    expect(order).toEqual(["signal-1", "operator", "signal-2"]);
  });

  it("pauses all calls for the provider's retry-after on a 429, then retries", async () => {
    vi.useFakeTimers();
    const settings = { ...fast, retries: 1, retryDelayMs: 100 };
    let calls = 0;
    const run = withResilience(async () => {
      calls++;
      if (calls === 1) {
        throw Object.assign(new Error("rate limited"), {
          statusCode: 429,
          responseHeaders: { "retry-after": "7" },
        });
      }
      return "ok";
    }, settings);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    expect(resilienceState(settings).pausedForMs).toBeGreaterThan(6_000);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(calls).toBe(2);
    await expect(run).resolves.toBe("ok");
  });

  it("defers instead of waiting when a provider asks for a long pause", async () => {
    vi.useFakeTimers();
    const settings = { ...fast, retries: 1 };
    let calls = 0;
    const run = withResilience(async () => {
      calls++;
      throw Object.assign(new Error("daily limit"), {
        statusCode: 429,
        responseHeaders: { "retry-after": "3600" },
      });
    }, settings);
    const outcome = expect(run).rejects.toMatchObject({ code: "rate_limited" });
    await vi.advanceTimersByTimeAsync(2_000);
    await outcome;
    expect(calls).toBe(1);
    const err = await run.catch((e: unknown) => e);
    expect(deferralReason(err)).toBe("rate_limited");
  });

  it("defers without calling when the provider's rate-limit window is exhausted", async () => {
    observeRateLimitHeaders(
      currentRateLimitKey(),
      new Headers({
        "x-ratelimit-requests-remaining": "0",
        "x-ratelimit-requests-reset": String(Math.floor(Date.now() / 1000) + 120),
      }),
    );
    let calls = 0;
    await expect(
      withResilience(async () => {
        calls++;
        return "ok";
      }, fast),
    ).rejects.toMatchObject({ code: "rate_limited" });
    expect(calls).toBe(0);
  });
});
