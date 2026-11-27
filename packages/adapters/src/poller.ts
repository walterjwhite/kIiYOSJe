/**
 * The polling loop and health record shared by the built-in adapters.
 *
 * One tick at a time (a timeout chain, not an interval), so a slow provider is never
 * hit by overlapping polls. After a failure the next tick waits longer: exponential
 * backoff with jitter, and at least as long as a `Retry-After` the provider sent. One
 * warning is logged per backoff window, with the failure class and the delay, never the
 * error text (an HTTP error body can hold message content). Spec: adapters-onboarding,
 * tasks 3, 4 and 6. Adapter packs use the same approach in packs/adapter.ts.
 *
 * `describe()` is what `/health` shows. The loop cannot know whether the matched
 * Directions are observe-only, so a working adapter is reported as `ok`; only adapter
 * packs report `observe`.
 */

import type { AdapterStatus } from "@mind/core";
import { logger } from "@mind/core";
import { classifyPollFailure } from "./errors.js";

const MAX_BACKOFF_MS = 30 * 60 * 1000;

export interface PollerOptions {
  readonly adapter: string;
  readonly account?: string | undefined;
  readonly pollMs: number;
  /** Test hook: a number in [0, 1). */
  readonly random?: () => number;
}

export class Poller {
  private state: AdapterStatus["state"] = "not configured";
  private reason: string | undefined = "not started";
  private lastSuccessAt: string | null = null;
  private failures = 0;
  private nextDelayMs: number;
  private timer: NodeJS.Timeout | undefined;
  private generation = 0;
  private recorded = false;
  private notConfiguredLogged = false;

  constructor(private readonly options: PollerOptions) {
    this.nextDelayMs = options.pollMs;
  }

  describe(): AdapterStatus {
    return { state: this.state, lastSuccessAt: this.lastSuccessAt, reason: this.reason };
  }

  /** Runs the first tick, then schedules the rest. Never throws. */
  async start(poll: () => Promise<void>): Promise<void> {
    this.stop();
    const generation = ++this.generation;
    await this.tick(poll, generation);
  }

  /** Stops scheduling. Safe to call any number of times. */
  stop(): void {
    this.generation += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Configured but nothing to poll (no credentials): report it and schedule nothing. */
  idle(reason: string): void {
    this.state = "not configured";
    this.reason = reason;
  }

  /** A tick that deliberately did nothing (still waiting out a rate limit): not a success. */
  skipped(): void {
    this.recorded = true;
  }

  /** A successful poll. */
  ok(): void {
    this.recorded = true;
    this.state = "ok";
    this.reason = undefined;
    this.lastSuccessAt = new Date().toISOString();
    this.failures = 0;
    this.nextDelayMs = this.options.pollMs;
    this.notConfiguredLogged = false;
  }

  /** A failed poll. Sets the state and the delay before the next tick. */
  fail(err: unknown): void {
    this.recorded = true;
    const failure = classifyPollFailure(err);
    this.reason = failure.reason;
    const log = { adapter: this.options.adapter, account: this.options.account };

    if (failure.kind === "not_configured" || failure.kind === "rejected") {
      this.state = "not configured";
      if (failure.kind === "rejected") {
        // Each try reaches the provider (an OAuth refresh, an API call), so it backs off; it
        // still tries, so credentials fixed later are picked up within MAX_BACKOFF_MS.
        this.failures += 1;
        this.nextDelayMs = this.backoffMs();
      } else {
        this.failures = 0;
        this.nextDelayMs = this.options.pollMs;
      }
      if (!this.notConfiguredLogged) {
        logger.info(log, "adapter: not configured, idle");
        this.notConfiguredLogged = true;
      }
      return;
    }

    this.state = "failing";
    this.failures += 1;
    const backoff = this.backoffMs();
    // A provider's Retry-After is honoured up to the backoff cap: setTimeout cannot wait longer
    // than about 24.8 days and fires at once when asked to, so an absurd value must not become 1 ms.
    this.nextDelayMs =
      failure.kind === "rate_limited"
        ? Math.min(
            Math.max(failure.retryAfterMs, backoff),
            Math.max(MAX_BACKOFF_MS, this.options.pollMs),
          )
        : backoff;
    logger.warn(
      { ...log, failure: failure.kind, retryInMs: Math.round(this.nextDelayMs) },
      "adapter: poll failed, backing off",
    );
  }

  private backoffMs(): number {
    const { pollMs, random } = this.options;
    const exponential = Math.min(
      Math.max(MAX_BACKOFF_MS, pollMs),
      pollMs * 2 ** (this.failures - 1),
    );
    return exponential * (0.75 + (random ?? Math.random)() * 0.5);
  }

  private async tick(poll: () => Promise<void>, generation: number): Promise<void> {
    this.recorded = false;
    try {
      await poll();
      if (!this.recorded) this.ok();
    } catch (err) {
      this.fail(err);
    }
    if (generation !== this.generation) return;
    this.timer = setTimeout(() => void this.tick(poll, generation), this.nextDelayMs);
  }
}
