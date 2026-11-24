import { afterEach, describe, expect, it, vi } from "vitest";
import { matchesKind, RefreshGate, SseParser } from "../src/live-events-core.js";

afterEach(() => vi.useRealTimers());

describe("SseParser", () => {
  it("assembles events across chunk boundaries and skips comments and other event types", () => {
    const p = new SseParser();
    const out = [
      ...p.push(
        'event: ready\ndata: {"schema":"mind.stream/1"}\n\n: ping\n\nid: 2026~1\nevent: au',
      ),
      ...p.push('dit\ndata: {"id":"e1","kind":"signal.processed","at":"x"}\n\n'),
      ...p.push('id: 2026~2\nevent: audit\ndata: {"id":"e2","kind":"goal.done","at":"y"}\n'),
      ...p.push("\n"),
    ];
    expect(out).toEqual([
      { id: undefined, event: "ready", data: '{"schema":"mind.stream/1"}' },
      { id: "2026~1", event: "audit", data: '{"id":"e1","kind":"signal.processed","at":"x"}' },
      { id: "2026~2", event: "audit", data: '{"id":"e2","kind":"goal.done","at":"y"}' },
    ]);
  });

  it("handles CRLF line endings", () => {
    const p = new SseParser();
    expect(p.push("id: 1\r\nevent: audit\r\ndata: {}\r\n\r\n")).toEqual([
      { id: "1", event: "audit", data: "{}" },
    ]);
  });
});

describe("matchesKind", () => {
  it("matches an exact kind, or a prefix ending in a dot", () => {
    expect(matchesKind(["signal.processed"], "signal.processed")).toBe(true);
    expect(matchesKind(["signal."], "signal.acknowledged")).toBe(true);
    expect(matchesKind(["signal."], "signals.redacted")).toBe(false);
    expect(matchesKind(["goal."], "signal.processed")).toBe(false);
    expect(matchesKind(["*"], "anything")).toBe(true);
  });
});

describe("RefreshGate", () => {
  it("reloads once for a burst of events while the panel is visible", () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    const gate = new RefreshGate(reload, () => true, 500);
    gate.notify();
    gate.notify();
    gate.notify();
    vi.advanceTimersByTime(499);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("only marks a hidden panel stale, and reloads it once when it is shown", () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    let visible = false;
    const gate = new RefreshGate(reload, () => visible, 500);
    gate.notify();
    gate.notify();
    vi.advanceTimersByTime(1000);
    expect(reload).not.toHaveBeenCalled();
    visible = true;
    gate.shown();
    expect(reload).toHaveBeenCalledTimes(1);
    gate.shown();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does nothing after it is disposed", () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    const gate = new RefreshGate(reload, () => true, 500);
    gate.notify();
    gate.dispose();
    vi.advanceTimersByTime(1000);
    expect(reload).not.toHaveBeenCalled();
  });
});
