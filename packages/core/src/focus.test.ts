import { describe, expect, it } from "vitest";
import { canFocus, type GoalFacts, isStale, lastActivityAt, resurfaceReasons } from "./focus.js";

const NOW = new Date("2026-03-10T12:00:00.000Z");
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();

const goal = (over: Partial<GoalFacts> = {}): GoalFacts => ({
  id: "g",
  focusedAt: null,
  updatedAt: days(-1),
  reviewAt: null,
  escalateBy: null,
  lastSignalAt: null,
  ...over,
});

describe("resurfaceReasons", () => {
  it("is empty for a goal nothing has happened to", () => {
    expect(resurfaceReasons(goal(), NOW, 3)).toEqual([]);
  });

  it("names a signal that arrived after the operator last touched the goal", () => {
    expect(resurfaceReasons(goal({ lastSignalAt: days(-0.5) }), NOW, 3)).toEqual(["new_signal"]);
  });

  it("ignores a signal that arrived before the last touch", () => {
    expect(resurfaceReasons(goal({ lastSignalAt: days(-3) }), NOW, 3)).toEqual([]);
  });

  it("names a deadline that is near, and one that has passed", () => {
    expect(resurfaceReasons(goal({ escalateBy: days(2) }), NOW, 3)).toEqual(["deadline_near"]);
    expect(resurfaceReasons(goal({ escalateBy: days(-1) }), NOW, 3)).toEqual(["deadline_passed"]);
  });

  it("does not name a deadline that is further away than the window", () => {
    expect(resurfaceReasons(goal({ escalateBy: days(10) }), NOW, 3)).toEqual([]);
  });

  it("names a review date that has passed", () => {
    expect(resurfaceReasons(goal({ reviewAt: days(-2) }), NOW, 3)).toEqual(["review_due"]);
    expect(resurfaceReasons(goal({ reviewAt: days(2) }), NOW, 3)).toEqual([]);
  });

  it("lists every reason that applies, in a fixed order", () => {
    const g = goal({ lastSignalAt: days(-0.5), escalateBy: days(1), reviewAt: days(-1) });
    expect(resurfaceReasons(g, NOW, 3)).toEqual(["new_signal", "deadline_near", "review_due"]);
  });

  it("ignores a date it cannot read", () => {
    expect(resurfaceReasons(goal({ escalateBy: "soon", reviewAt: "later" }), NOW, 3)).toEqual([]);
  });
});

describe("lastActivityAt and isStale", () => {
  it("is the later of the last touch and the last linked signal", () => {
    expect(lastActivityAt(goal({ updatedAt: days(-10), lastSignalAt: days(-2) }))).toBe(days(-2));
    expect(lastActivityAt(goal({ updatedAt: days(-1), lastSignalAt: days(-20) }))).toBe(days(-1));
  });

  it("is stale only after the configured number of idle days", () => {
    expect(isStale(goal({ updatedAt: days(-31) }), NOW, 30)).toBe(true);
    expect(isStale(goal({ updatedAt: days(-29) }), NOW, 30)).toBe(false);
  });

  it("is not stale while signals keep arriving", () => {
    expect(isStale(goal({ updatedAt: days(-90), lastSignalAt: days(-1) }), NOW, 30)).toBe(false);
  });

  it("counts agent activity: a goal whose only recent activity is an agent report is not stale", () => {
    const g = goal({ updatedAt: days(-90), lastAgentAt: days(-1) });
    expect(lastActivityAt(g)).toBe(days(-1));
    expect(isStale(g, NOW, 30)).toBe(false);
  });
});

describe("canFocus", () => {
  const focused = (id: string): GoalFacts => goal({ id, focusedAt: days(-1) });

  it("allows a goal while the set has room", () => {
    expect(canFocus([focused("a"), goal({ id: "b" })], "b", 3)).toEqual({ ok: true });
  });

  it("refuses when the set is full, and names who is in it", () => {
    const full = [focused("a"), focused("b"), focused("c"), goal({ id: "d" })];
    expect(canFocus(full, "d", 3)).toEqual({ ok: false, focused: ["a", "b", "c"] });
  });

  it("allows a goal that is already in focus even when the set is full", () => {
    const full = [focused("a"), focused("b"), focused("c")];
    expect(canFocus(full, "a", 3)).toEqual({ ok: true });
  });

  it("counts a lowered limit against the goals already in focus", () => {
    const two = [focused("a"), focused("b"), goal({ id: "c" })];
    expect(canFocus(two, "c", 2)).toEqual({ ok: false, focused: ["a", "b"] });
  });
});
