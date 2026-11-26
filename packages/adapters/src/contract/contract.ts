/**
 * The adapter contract, as vitest cases (spec: adapters-onboarding, task 3).
 *
 * `adapterContract(subject)` registers the same cases for any adapter: missing
 * credentials, 401, a revoked token, 429 with Retry-After, 5xx with backoff, recovery,
 * an idempotent `stop()`, and `send` present only with `canSend`. Every HTTP call goes
 * to a fake `fetch` stubbed on `globalThis`; nothing reaches the network. Timers are
 * fake, and `Math.random` is pinned so the jittered backoff is exact.
 *
 * Credentials live in a temp config directory with the provider environment variables
 * removed, so a developer's real tokens are never read.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Adapter } from "@mind/core";
import { resetCredentialCache } from "@mind/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetGoogleTokenCache } from "../google/auth.js";
import { resetOutlookTokenCache } from "../outlook/auth.js";

/** A fake credential the cases look for in `describe()`: it must never appear there. */
export const FAKE_TOKEN = "fake-token-for-contract-tests";

/** Poll interval every subject is built with. */
export const CONTRACT_POLL_MS = 1000;

/** One body that every built-in adapter reads as "nothing new". */
const EMPTY_OK_BODY = {
  messages: [],
  value: [],
  items: [],
  issues: [],
  comments: [],
  login: "tester",
  accountId: "account-1",
  displayName: "Tester",
  user_id: "@tester:matrix.test",
  next_batch: "batch-1",
  access_token: FAKE_TOKEN,
  expires_in: 3600,
};

export type Responder = (url: string) => Response;

export const respond = {
  ok: (): Response => Response.json(EMPTY_OK_BODY),
  status: (status: number, headers: Record<string, string> = {}): Response =>
    new Response(JSON.stringify({ error: "synthetic" }), { status, headers }),
  /** What an OAuth token endpoint says for a revoked refresh token. */
  invalidGrant: (): Response =>
    new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }),
};

export interface ContractSubject {
  readonly name: string;
  /** No credentials at all. */
  readonly unconfigured: () => Adapter;
  /** Fake credentials. Omit for an adapter with no HTTP path (an adapter pack). */
  readonly configured?: () => Adapter;
  /** The provider's answer once the token is revoked. Defaults to a 401. */
  readonly revoked?: Responder;
  /**
   * OAuth token endpoint. It answers normally in every case but the revoked one, so a
   * 401, 429, or 5xx comes from the provider API itself.
   */
  readonly tokenUrl?: RegExp;
  /** Make the case pass only if `describe()` exists; built-in adapters all report it. */
  readonly describes?: boolean;
}

interface FakeFetch {
  calls: string[];
  revoking: boolean;
  responder: Responder;
}

function urlOf(input: unknown): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input instanceof Request ? input.url : String(input);
}

export function adapterContract(subject: ContractSubject): void {
  describe(`adapter contract: ${subject.name}`, () => {
    const started: Adapter[] = [];
    let fake: FakeFetch;
    let configDir: string;
    const savedEnv = new Map<string, string | undefined>();

    const start = async (adapter: Adapter): Promise<Adapter> => {
      started.push(adapter);
      await expect(adapter.start(() => {})).resolves.toBeUndefined();
      return adapter;
    };

    beforeEach(() => {
      for (const key of Object.keys(process.env)) {
        if (
          /^(MIND_(GOOGLE|OUTLOOK|GMESSAGES|CALENDAR|GITHUB|JIRA)_|GITHUB_TOKEN$|JIRA_)/.test(key)
        ) {
          savedEnv.set(key, process.env[key]);
          delete process.env[key];
        }
      }
      savedEnv.set("MIND_CONFIG_DIR", process.env["MIND_CONFIG_DIR"]);
      configDir = mkdtempSync(join(tmpdir(), "mind-contract-"));
      process.env["MIND_CONFIG_DIR"] = configDir;
      resetCredentialCache();
      resetGoogleTokenCache();
      resetOutlookTokenCache();

      fake = { calls: [], revoking: false, responder: respond.ok };
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: unknown) => {
          const url = urlOf(input);
          fake.calls.push(url);
          if (subject.tokenUrl?.test(url) && !fake.revoking) return respond.ok();
          return fake.responder(url);
        }),
      );
      vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
      });
      vi.spyOn(Math, "random").mockReturnValue(0.5);
    });

    afterEach(async () => {
      for (const adapter of started.splice(0)) await adapter.stop();
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      for (const [key, value] of savedEnv) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      savedEnv.clear();
      resetCredentialCache();
      rmSync(configDir, { recursive: true, force: true });
    });

    const expectSafeStatus = (adapter: Adapter, states: readonly string[]): void => {
      if (!subject.describes) return;
      const status = adapter.describe?.();
      expect(status).toBeDefined();
      expect(states).toContain(status?.state);
      const text = JSON.stringify(status);
      expect(text).not.toContain(FAKE_TOKEN);
      expect(text).not.toMatch(/https?:\/\//);
      expect(text).not.toMatch(/@[a-z0-9-]+\.test/i);
    };

    it("without credentials, start() resolves, reports not configured, and calls nothing", async () => {
      const adapter = await start(subject.unconfigured());
      await vi.advanceTimersByTimeAsync(CONTRACT_POLL_MS * 5);
      expect(fake.calls).toEqual([]);
      expectSafeStatus(adapter, ["not configured"]);
      if (subject.describes) expect(adapter.describe?.().lastSuccessAt ?? null).toBeNull();
    });

    it("offers send() exactly when capabilities.canSend says so", () => {
      for (const adapter of [subject.unconfigured(), subject.configured?.()]) {
        if (!adapter) continue;
        expect(typeof adapter.send === "function").toBe(adapter.capabilities.canSend);
      }
    });

    it("stop() is safe before start, twice in a row, and ends polling", async () => {
      const adapter = subject.configured?.() ?? subject.unconfigured();
      await expect(adapter.stop()).resolves.toBeUndefined();
      await start(adapter);
      await adapter.stop();
      await expect(adapter.stop()).resolves.toBeUndefined();
      const before = fake.calls.length;
      await vi.advanceTimersByTimeAsync(CONTRACT_POLL_MS * 20);
      expect(fake.calls.length).toBe(before);
    });

    const configured = subject.configured;
    if (!configured) return;

    it("with working credentials, polls and reports ok with lastSuccessAt", async () => {
      const adapter = await start(configured());
      expect(fake.calls.length).toBeGreaterThan(0);
      expectSafeStatus(adapter, ["ok"]);
      if (subject.describes) {
        const at = adapter.describe?.().lastSuccessAt;
        expect(typeof at === "string" && !Number.isNaN(Date.parse(at))).toBe(true);
      }
      const before = fake.calls.length;
      await vi.advanceTimersByTimeAsync(CONTRACT_POLL_MS);
      expect(fake.calls.length).toBeGreaterThan(before);
    });

    it("a 401 degrades without throwing out of start() or a later poll", async () => {
      fake.responder = () => respond.status(401);
      const adapter = await start(configured());
      await vi.advanceTimersByTimeAsync(CONTRACT_POLL_MS * 3);
      expectSafeStatus(adapter, ["not configured", "failing"]);
    });

    it("a revoked token degrades without throwing", async () => {
      fake.revoking = true;
      fake.responder = subject.revoked ?? (() => respond.status(401));
      const adapter = await start(configured());
      await vi.advanceTimersByTimeAsync(CONTRACT_POLL_MS * 3);
      expectSafeStatus(adapter, ["not configured", "failing"]);
    });

    it("a 429 with Retry-After waits at least that long before calling again", async () => {
      const retryAfterSeconds = 30;
      fake.responder = () => respond.status(429, { "retry-after": String(retryAfterSeconds) });
      const adapter = await start(configured());
      const afterFirst = fake.calls.length;
      expect(afterFirst).toBeGreaterThan(0);
      expectSafeStatus(adapter, ["failing"]);

      await vi.advanceTimersByTimeAsync(retryAfterSeconds * 1000 - 1);
      expect(fake.calls.length).toBe(afterFirst);

      fake.responder = respond.ok;
      await vi.advanceTimersByTimeAsync(2);
      expect(fake.calls.length).toBeGreaterThan(afterFirst);
      expectSafeStatus(adapter, ["ok"]);
    });

    it("a 5xx is failing, retried with growing backoff, and recovers", async () => {
      fake.responder = () => respond.status(503);
      const adapter = await start(configured());
      expectSafeStatus(adapter, ["failing"]);
      const afterFirst = fake.calls.length;

      // First failure: the next try is one poll interval away.
      await vi.advanceTimersByTimeAsync(CONTRACT_POLL_MS);
      const afterSecond = fake.calls.length;
      expect(afterSecond).toBeGreaterThan(afterFirst);

      // Second failure: twice the interval. Nothing happens after only one.
      await vi.advanceTimersByTimeAsync(CONTRACT_POLL_MS);
      expect(fake.calls.length).toBe(afterSecond);

      fake.responder = respond.ok;
      await vi.advanceTimersByTimeAsync(CONTRACT_POLL_MS);
      expect(fake.calls.length).toBeGreaterThan(afterSecond);
      expectSafeStatus(adapter, ["ok"]);
    });

    it("a source that fails to start does not stop another from starting", async () => {
      fake.responder = () => respond.status(500);
      const broken = configured();
      const missing = subject.unconfigured();
      await Promise.all([start(broken), start(missing)]);
      fake.responder = respond.ok;
      const healthy = await start(configured());
      expectSafeStatus(healthy, ["ok"]);
    });
  });
}
