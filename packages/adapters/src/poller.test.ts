import { HttpError } from "@mind/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyPollFailure } from "./errors.js";
import { Poller } from "./poller.js";

const MINUTE = 60_000;
const POLL_MS = MINUTE;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A poll that fails with `err` the first time and succeeds after; counts calls. */
function failingOnce(err: unknown) {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    poll: async () => {
      calls += 1;
      if (calls === 1) throw err;
    },
  };
}

const poller = () => new Poller({ adapter: "test", pollMs: POLL_MS, random: () => 0.5 });

describe("Poller", () => {
  it("does not turn an absurd Retry-After into an immediate retry", async () => {
    const p = poller();
    const src = failingOnce(new HttpError(429, "https://x.test", "", 1e9));
    await p.start(src.poll);
    await vi.advanceTimersByTimeAsync(29 * MINUTE);
    expect(src.calls).toBe(1);
    // Capped at the 30-minute backoff ceiling, so it does try again.
    await vi.advanceTimersByTimeAsync(1.5 * MINUTE);
    expect(src.calls).toBe(2);
    p.stop();
  });

  it("backs off after the provider rejects the credentials, and still recovers", async () => {
    const p = poller();
    let calls = 0;
    await p.start(async () => {
      calls += 1;
      if (calls <= 3) throw new HttpError(401, "https://x.test", "");
    });
    expect(p.describe().state).toBe("not configured");
    await vi.advanceTimersByTimeAsync(POLL_MS * 1.01); // second try after one interval
    expect(calls).toBe(2);
    await vi.advanceTimersByTimeAsync(POLL_MS * 1.01); // third waits two intervals
    expect(calls).toBe(2);
    await vi.advanceTimersByTimeAsync(POLL_MS * 1.01);
    expect(calls).toBe(3);
    await vi.advanceTimersByTimeAsync(POLL_MS * 4.1);
    expect(calls).toBe(4);
    expect(p.describe().state).toBe("ok");
    p.stop();
  });
});

describe("classifyPollFailure", () => {
  it("reads a 403 that is a rate limit as a rate limit, not rejected credentials", () => {
    expect(
      classifyPollFailure(
        new HttpError(
          403,
          "https://x.test",
          '{"error":{"errors":[{"reason":"userRateLimitExceeded"}]}}',
        ),
      ).kind,
    ).toBe("rate_limited");
    expect(classifyPollFailure(new HttpError(403, "https://x.test", "", 30))).toMatchObject({
      kind: "rate_limited",
      retryAfterMs: 30_000,
    });
    expect(classifyPollFailure(new HttpError(403, "https://x.test", "Forbidden")).kind).toBe(
      "rejected",
    );
  });
});
