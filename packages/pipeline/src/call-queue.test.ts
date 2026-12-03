import { afterEach, describe, expect, it, vi } from "vitest";
import { asInteractive, CallQueue, CallQueueFullError, currentPriority } from "./call-queue.js";

afterEach(() => vi.useRealTimers());

/** A call that stays running until `release()` is called. */
function gate() {
  let release!: () => void;
  const done = new Promise<void>((r) => {
    release = r;
  });
  return { release, done };
}

const tick = () => new Promise((r) => setImmediate(r));

describe("currentPriority", () => {
  it("is background unless the work runs inside asInteractive", async () => {
    expect(currentPriority()).toBe("background");
    await asInteractive(async () => {
      await tick();
      expect(currentPriority()).toBe("interactive");
    });
    expect(currentPriority()).toBe("background");
  });
});

describe("CallQueue", () => {
  it("runs one call at a time by default and the rest wait their turn", async () => {
    const queue = new CallQueue({ maxConcurrent: 1, maxPerMinute: 0 });
    let running = 0;
    let peak = 0;
    const call = async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return "done";
    };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => queue.run("background", call)),
    );
    expect(results).toEqual(Array(5).fill("done"));
    expect(peak).toBe(1);
  });

  it("starts a waiting interactive call before waiting background calls", async () => {
    const queue = new CallQueue({ maxConcurrent: 1, maxPerMinute: 0 });
    const first = gate();
    const order: string[] = [];
    const busy = queue.run("background", async () => {
      await first.done;
      order.push("bg-1");
    });
    const bg2 = queue.run("background", async () => {
      order.push("bg-2");
    });
    const bg3 = queue.run("background", async () => {
      order.push("bg-3");
    });
    const ui = queue.run("interactive", async () => {
      order.push("ui");
    });
    expect(queue.state()).toMatchObject({ running: 1, queued: 3, queuedInteractive: 1 });
    first.release();
    await Promise.all([busy, bg2, bg3, ui]);
    expect(order).toEqual(["bg-1", "ui", "bg-2", "bg-3"]);
  });

  it("starts no more than maxPerMinute calls in any minute", async () => {
    vi.useFakeTimers();
    const queue = new CallQueue({ maxConcurrent: 4, maxPerMinute: 2 });
    const started: number[] = [];
    const runs = Array.from({ length: 3 }, () =>
      queue.run("background", async () => {
        started.push(Date.now());
      }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(started).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(started).toHaveLength(3);
    await Promise.all(runs);
  });

  it("treats maxPerMinute 0 as no rate limit", async () => {
    vi.useFakeTimers();
    const queue = new CallQueue({ maxConcurrent: 8, maxPerMinute: 0 });
    let started = 0;
    const runs = Array.from({ length: 8 }, () =>
      queue.run("background", async () => {
        started++;
      }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toBe(8);
    await Promise.all(runs);
  });

  it("holds every new call while paused by a provider's retry-after", async () => {
    vi.useFakeTimers();
    const queue = new CallQueue({ maxConcurrent: 1, maxPerMinute: 0 });
    queue.pauseFor(5_000);
    expect(queue.state().pausedForMs).toBe(5_000);
    let ran = false;
    const run = queue.run("interactive", async () => {
      ran = true;
    });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(ran).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(ran).toBe(true);
    await run;
    expect(queue.state().pausedForMs).toBe(0);
  });

  it("keeps the longer pause when two arrive", () => {
    vi.useFakeTimers();
    const queue = new CallQueue({ maxConcurrent: 1, maxPerMinute: 0 });
    queue.pauseFor(10_000);
    queue.pauseFor(2_000);
    expect(queue.state().pausedForMs).toBe(10_000);
  });

  it("holds only the paused provider's calls, not other providers'", async () => {
    vi.useFakeTimers();
    const queue = new CallQueue({ maxConcurrent: 2, maxPerMinute: 0 });
    queue.pauseForProvider("groq", 5_000);
    const started: string[] = [];
    const runs = [
      queue.run("background", async () => void started.push("groq"), "groq"),
      queue.run("background", async () => void started.push("google"), "google"),
    ];
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(["google"]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(started).toEqual(["google", "groq"]);
    await Promise.all(runs);
  });

  it("applies the provider's own requests-per-minute on top of the global one", async () => {
    vi.useFakeTimers();
    const queue = new CallQueue({
      maxConcurrent: 4,
      maxPerMinute: 0,
      providerRate: (provider) => (provider === "groq" ? 2 : undefined),
    });
    const started: string[] = [];
    const runs = [
      queue.run("background", async () => void started.push("g1"), "groq"),
      queue.run("background", async () => void started.push("g2"), "groq"),
      queue.run("background", async () => void started.push("g3"), "groq"),
      queue.run("background", async () => void started.push("c1"), "cerebras"),
      queue.run("background", async () => void started.push("c2"), "cerebras"),
      queue.run("background", async () => void started.push("c3"), "cerebras"),
    ];
    await vi.advanceTimersByTimeAsync(0);
    expect(started.sort()).toEqual(["c1", "c2", "c3", "g1", "g2"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(started).toContain("g3");
    await Promise.all(runs);
  });

  it("refuses a call when that priority's queue is full", async () => {
    const queue = new CallQueue(
      { maxConcurrent: 1, maxPerMinute: 0 },
      { background: 1, interactive: 1 },
    );
    const first = gate();
    const busy = queue.run("background", () => first.done);
    const waiting = queue.run("background", async () => "ok");
    await expect(queue.run("background", async () => "no")).rejects.toBeInstanceOf(
      CallQueueFullError,
    );
    // Interactive work has its own room, so a background backlog never blocks the operator.
    const ui = queue.run("interactive", async () => "ui");
    first.release();
    await expect(Promise.all([busy, waiting, ui])).resolves.toEqual([undefined, "ok", "ui"]);
  });

  it("passes a failure through and frees the slot", async () => {
    const queue = new CallQueue({ maxConcurrent: 1, maxPerMinute: 0 });
    await expect(
      queue.run("background", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await expect(queue.run("background", async () => 1)).resolves.toBe(1);
    expect(queue.state()).toMatchObject({ running: 0, queued: 0 });
  });

  it("applies new limits to calls already waiting", async () => {
    const queue = new CallQueue({ maxConcurrent: 1, maxPerMinute: 0 });
    const first = gate();
    let started = 0;
    const runs = [
      queue.run("background", async () => {
        started++;
        await first.done;
      }),
      queue.run("background", async () => {
        started++;
        await first.done;
      }),
    ];
    await tick();
    expect(started).toBe(1);
    queue.configure({ maxConcurrent: 2, maxPerMinute: 0 });
    await tick();
    expect(started).toBe(2);
    first.release();
    await Promise.all(runs);
  });
});
