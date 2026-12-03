import { beforeEach, describe, expect, it } from "vitest";
import {
  dailyLimitReached,
  noteModelCall,
  observeRateLimitHeaders,
  providerGate,
  providerRequestsPerMinute,
  rateLimitKeyFor,
  rateLimitSnapshot,
  resetRateLimits,
} from "./rate-limits.js";

beforeEach(() => resetRateLimits());

describe("rateLimitKeyFor", () => {
  it("uses the provider name, except openai-compatible which keys on the host", () => {
    expect(rateLimitKeyFor("groq")).toBe("groq");
    expect(rateLimitKeyFor("google")).toBe("google");
    expect(rateLimitKeyFor("openai-compatible", "https://openrouter.ai/api/v1")).toBe(
      "openrouter.ai",
    );
    expect(rateLimitKeyFor("openai-compatible", "https://api.mistral.ai/v1")).toBe(
      "api.mistral.ai",
    );
  });
});

describe("observeRateLimitHeaders", () => {
  it("parses OpenRouter-style x-ratelimit-requests-* headers", () => {
    const headers = new Headers({
      "x-ratelimit-requests-limit": "20",
      "x-ratelimit-requests-remaining": "17",
      "x-ratelimit-requests-reset": "30s",
    });
    observeRateLimitHeaders("openrouter.ai", headers);
    const snap = rateLimitSnapshot("openrouter.ai");
    expect(snap?.limit).toBe(20);
    expect(snap?.remaining).toBe(17);
    expect(snap?.resetAt).toBeGreaterThan(Date.now());
  });

  it("parses Groq-style x-ratelimit-limit/remaining/reset-requests headers", () => {
    const headers = new Headers({
      "x-ratelimit-limit-requests": "30",
      "x-ratelimit-remaining-requests": "29",
      "x-ratelimit-reset-requests": "42.5",
    });
    observeRateLimitHeaders("groq", headers);
    const snap = rateLimitSnapshot("groq");
    expect(snap?.limit).toBe(30);
    expect(snap?.remaining).toBe(29);
    expect(snap?.resetAt).toBeGreaterThan(Date.now());
  });

  it("prefers the requests dimension over token headers", () => {
    const headers = new Headers({
      "x-ratelimit-requests-limit": "20",
      "x-ratelimit-requests-remaining": "20",
      "x-ratelimit-tokens-limit": "100000",
      "x-ratelimit-tokens-remaining": "99000",
    });
    observeRateLimitHeaders("openrouter.ai", headers);
    expect(rateLimitSnapshot("openrouter.ai")?.limit).toBe(20);
  });

  it("ignores headers without a requests dimension when only token limits exist", () => {
    const headers = new Headers({
      "x-ratelimit-tokens-limit": "100000",
      "x-ratelimit-tokens-remaining": "99000",
    });
    observeRateLimitHeaders("groq", headers);
    expect(rateLimitSnapshot("groq")).toBeUndefined();
  });
});

describe("providerRequestsPerMinute", () => {
  it("returns the static table value for providers without observations", () => {
    expect(providerRequestsPerMinute("groq")).toBe(30);
    expect(providerRequestsPerMinute("google")).toBe(15);
    expect(providerRequestsPerMinute("ollama")).toBeUndefined();
  });

  it("tightens the rate as the observed window drains", () => {
    observeRateLimitHeaders(
      "openrouter.ai",
      new Headers({
        "x-ratelimit-requests-limit": "20",
        "x-ratelimit-requests-remaining": "2",
        "x-ratelimit-requests-reset": "50s",
      }),
    );
    const rpm = providerRequestsPerMinute("openrouter.ai");
    // ~2 remaining over ~50s ≈ 2.4/min * 0.9 safety ≈ 2.2, well under the table's 20
    expect(rpm).toBeLessThan(5);
  });

  it("pauses the provider when the window is exhausted", () => {
    observeRateLimitHeaders(
      "groq",
      new Headers({
        "x-ratelimit-limit-requests": "30",
        "x-ratelimit-remaining-requests": "0",
        "x-ratelimit-reset-requests": "30",
      }),
    );
    const gate = providerGate("groq");
    expect(gate.pauseMs).toBeGreaterThan(20_000);
  });
});

describe("daily cap", () => {
  it("trips after requestsPerDay calls in a day", () => {
    // openrouter.ai static table: 50/day
    for (let i = 0; i < 50; i++) noteModelCall("openrouter.ai");
    expect(dailyLimitReached("openrouter.ai")).toBe(true);
    expect(dailyLimitReached("groq")).toBe(false);
  });

  it("does not cap providers without a daily limit", () => {
    for (let i = 0; i < 200; i++) noteModelCall("ollama");
    expect(dailyLimitReached("ollama")).toBe(false);
  });
});
