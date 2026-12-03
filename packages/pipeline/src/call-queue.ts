/**
 * The one line every model call waits in, so mind is a polite client of any
 * provider: a free cloud tier, a shared gateway, or a local model on a laptop CPU.
 *
 * - **Calls at once** (`maxConcurrent`, default 1). Others wait.
 * - **Calls per minute** (`maxPerMinute`, 0 = no limit). A sliding 60-second
 *   window over call start times, so a backlog cannot burst.
 * - **Provider pause.** A 429 pauses every new call for the provider's
 *   `retry-after` (resilience.ts calls `pauseFor`).
 * - **Priority.** Work the operator is waiting on (a request from the extension
 *   or CLI) starts before background work (signals arriving from adapters, the
 *   deferred-retry sweep). A running call is never interrupted; priority only
 *   decides who goes next. Each priority has its own bounded queue, so a backlog
 *   of signals cannot crowd out the operator.
 *
 * Priority travels with the async context (AsyncLocalStorage): the server runs
 * operator requests inside `asInteractive`, and everything else is background.
 */

import { AsyncLocalStorage } from "node:async_hooks";

export type CallPriority = "interactive" | "background";

const priorityContext = new AsyncLocalStorage<CallPriority>();

/** Run `fn` (and every model call it makes, however deep) as work the operator is waiting on. */
export function asInteractive<T>(fn: () => T): T {
  return priorityContext.run("interactive", fn);
}

/** The priority of the current async context. Background unless inside `asInteractive`. */
export function currentPriority(): CallPriority {
  return priorityContext.getStore() ?? "background";
}

const signalContext = new AsyncLocalStorage<string>();

/** Run `fn` with every model call inside it attributed to `signalId`. */
export function asSignal<T>(signalId: string, fn: () => T): T {
  return signalContext.run(signalId, fn);
}

/**
 * Attribute every model call made from here on in this async context to
 * `signalId`, for callers (like ingest) that learn the id partway through.
 */
export function enterSignal(signalId: string): void {
  signalContext.enterWith(signalId);
}

/** The signal being processed in this async context, if any. */
export function currentSignalId(): string | undefined {
  return signalContext.getStore();
}

export interface QueueLimits {
  readonly maxConcurrent: number;
  /** 0 means no per-minute limit. */
  readonly maxPerMinute: number;
  /**
   * Per-provider requests-per-minute ceiling (rate-limits.ts), keyed by the
   * provider's rate-limit key. Can only tighten `maxPerMinute`, never loosen
   * it. Undefined or absent means no provider-level cap.
   */
  readonly providerRate?: ((provider: string) => number | undefined) | undefined;
}

export type QueueCapacity = Record<CallPriority, number>;

/** Calls allowed to wait, per priority. More than this fail at once. */
export const DEFAULT_QUEUE_CAPACITY: QueueCapacity = { background: 50, interactive: 20 };

const WINDOW_MS = 60_000;

export class CallQueueFullError extends Error {
  constructor(readonly priority: CallPriority) {
    super(`too many ${priority} model calls are already waiting`);
    this.name = "CallQueueFullError";
  }
}

interface Waiter {
  /** The provider's rate-limit key, when the caller knows it (resilience.ts). */
  provider?: string | undefined;
  start(): void;
}

export interface CallQueueState {
  readonly running: number;
  /** All waiting calls, both priorities. */
  readonly queued: number;
  readonly queuedInteractive: number;
  /** How long new calls are held because a provider asked us to slow down. */
  readonly pausedForMs: number;
}

export class CallQueue {
  private running = 0;
  private readonly waiting: Record<CallPriority, Waiter[]> = { interactive: [], background: [] };
  private starts: number[] = [];
  private readonly startsByProvider = new Map<string, number[]>();
  private pausedUntil = 0;
  private readonly providerPausedUntil = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private held = 0;

  constructor(
    private limits: QueueLimits,
    private readonly capacity: QueueCapacity = DEFAULT_QUEUE_CAPACITY,
  ) {}

  /** Change the limits. Calls already waiting are held to the new ones. */
  configure(limits: QueueLimits): void {
    this.limits = limits;
    this.pump();
  }

  run<T>(priority: CallPriority, fn: () => Promise<T>, provider?: string): Promise<T> {
    const line = this.waiting[priority];
    if (line.length >= this.capacity[priority]) {
      return Promise.reject(new CallQueueFullError(priority));
    }
    return new Promise<T>((resolve, reject) => {
      line.push({
        provider,
        start: () => {
          this.running++;
          this.starts.push(Date.now());
          if (provider !== undefined) {
            const list = this.startsByProvider.get(provider) ?? [];
            list.push(Date.now());
            this.startsByProvider.set(provider, list);
          }
          fn()
            .then(resolve, reject)
            .finally(() => {
              this.running--;
              this.pump();
            });
        },
      });
      this.pump();
    });
  }

  /** Hold every new call for `ms`. A shorter pause never cuts a longer one short. */
  pauseFor(ms: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + Math.max(0, ms));
    this.pump();
  }

  /**
   * Hold new calls to `provider` for `ms` — a pause that provider asked for
   * (exhausted rate-limit window, daily cap). Other providers are unaffected.
   */
  pauseForProvider(provider: string, ms: number): void {
    const until = Date.now() + Math.max(0, ms);
    this.providerPausedUntil.set(
      provider,
      Math.max(this.providerPausedUntil.get(provider) ?? 0, until),
    );
    this.pump();
  }

  /**
   * Keep the process alive while calls wait in the queue. The wait timer is
   * unref'd so a queued call cannot keep a server alive on shutdown; a
   * short-lived CLI (demo seed, eval) has no other pending work and would
   * exit 13 mid-run once calls start queueing. Hold the loop for the
   * duration of such a run and call the returned release when it ends.
   * Holds nest; the loop is unref'd again only when the last one releases.
   */
  holdEventLoop(): () => void {
    this.held++;
    this.timer?.ref?.();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.held === 0) this.timer?.unref?.();
    };
  }

  /** Milliseconds left on a provider pause; 0 when calls may start. */
  pausedForMs(): number {
    return Math.max(0, this.pausedUntil - Date.now());
  }

  state(): CallQueueState {
    return {
      running: this.running,
      queued: this.waiting.interactive.length + this.waiting.background.length,
      queuedInteractive: this.waiting.interactive.length,
      pausedForMs: this.pausedForMs(),
    };
  }

  private pump(): void {
    while (this.running < this.limits.maxConcurrent && this.hasWaiting()) {
      // A call blocked on its own provider's limit does not hold up calls to
      // other providers; priority order is kept among the calls that can start.
      const queues = [this.waiting.interactive, this.waiting.background];
      let started = false;
      for (const line of queues) {
        for (let i = 0; i < line.length; i++) {
          if (this.waitBeforeNextStart(line[i]?.provider) === 0) {
            line.splice(i, 1)[0]?.start();
            started = true;
            break;
          }
        }
        if (started) break;
      }
      if (!started) {
        this.wakeIn(this.nextWait());
        return;
      }
    }
  }

  /** The soonest any waiting call can start — the next pump should run then. */
  private nextWait(): number {
    let wait = Number.POSITIVE_INFINITY;
    for (const line of [this.waiting.interactive, this.waiting.background]) {
      for (const waiter of line) {
        wait = Math.min(wait, this.waitBeforeNextStart(waiter.provider));
      }
    }
    return wait === Number.POSITIVE_INFINITY ? 0 : wait;
  }

  private hasWaiting(): boolean {
    return this.waiting.interactive.length > 0 || this.waiting.background.length > 0;
  }

  private waitBeforeNextStart(provider?: string): number {
    const now = Date.now();
    let wait = Math.max(0, this.pausedUntil - now);

    if (provider !== undefined) {
      const providerPause = (this.providerPausedUntil.get(provider) ?? 0) - now;
      if (providerPause > 0) wait = Math.max(wait, providerPause);

      const providerStarts = (this.startsByProvider.get(provider) ?? []).filter(
        (t) => now - t < WINDOW_MS,
      );
      this.startsByProvider.set(provider, providerStarts);
      const providerMax = this.limits.providerRate?.(provider);
      if (providerMax !== undefined && providerMax > 0 && providerStarts.length >= providerMax) {
        const windowStart = providerStarts[providerStarts.length - Math.ceil(providerMax)] ?? now;
        wait = Math.max(wait, windowStart + WINDOW_MS - now);
      }
    }

    this.starts = this.starts.filter((t) => now - t < WINDOW_MS);
    const max = this.limits.maxPerMinute;
    if (max > 0 && this.starts.length >= max) {
      wait = Math.max(wait, (this.starts[this.starts.length - max] ?? now) + WINDOW_MS - now);
    }
    return wait;
  }

  private wakeIn(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.pump();
    }, ms);
    // A waiting model call must not keep the process alive on shutdown,
    // unless a caller holds the loop (holdEventLoop) for a finite run.
    if (this.held === 0) this.timer.unref?.();
  }
}
