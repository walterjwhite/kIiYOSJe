import { describe, expect, it } from "vitest";
import {
  type Interruptible,
  heldUrgent,
  interruptionsToShow,
  isBreak,
} from "../src/interruptions.js";

const NOW = new Date("2026-11-23T12:00:00.000Z");
const SINCE = "2026-11-23T11:00:00.000Z";
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000).toISOString();

const msg = (id: string, over: Partial<Interruptible> = {}): Interruptible => ({
  id,
  goalId: null,
  queuedAt: "2026-11-23T11:30:00.000Z",
  timing: { bucket: "now", actBy: null },
  ...over,
});

const base = {
  focusGoalIds: new Set(["g"]),
  since: SINCE,
  now: NOW,
  breakThroughMinutes: 30,
  released: new Set<string>(),
  dismissed: new Set<string>(),
};

describe("heldUrgent", () => {
  it("is urgent messages outside the focus set that arrived after Focus mode started", () => {
    const items = [
      msg("urgent"),
      msg("in-focus", { goalId: "g" }),
      msg("not-urgent", { timing: { bucket: "today", actBy: null } }),
      msg("before", { queuedAt: "2026-11-23T10:00:00.000Z" }),
      msg("other-goal", { goalId: "later-goal" }),
    ];
    expect(heldUrgent(items, base.focusGoalIds, SINCE).map((i) => i.id)).toEqual([
      "urgent",
      "other-goal",
    ]);
  });
});

describe("interruptionsToShow", () => {
  const items = [msg("soon", { timing: { bucket: "now", actBy: minutes(10) } }), msg("later")];

  it("at breaks: shows only what is due within the window until a break releases the rest", () => {
    expect(interruptionsToShow(items, { ...base, mode: "breaks" }).map((i) => i.id)).toEqual([
      "soon",
    ]);
    expect(
      interruptionsToShow(items, { ...base, mode: "breaks", released: new Set(["later"]) }).map(
        (i) => i.id,
      ),
    ).toEqual(["soon", "later"]);
  });

  it("never: holds everything except what is due within the window", () => {
    expect(
      interruptionsToShow(items, { ...base, mode: "never", released: new Set(["later"]) }).map(
        (i) => i.id,
      ),
    ).toEqual(["soon"]);
  });

  it("immediately: shows every urgent message outside the focus set", () => {
    expect(interruptionsToShow(items, { ...base, mode: "immediately" }).map((i) => i.id)).toEqual([
      "soon",
      "later",
    ]);
  });

  it("a window of 0 lets nothing break through", () => {
    expect(interruptionsToShow(items, { ...base, mode: "breaks", breakThroughMinutes: 0 })).toEqual(
      [],
    );
  });

  it("does not show a message the operator set aside", () => {
    expect(
      interruptionsToShow(items, {
        ...base,
        mode: "immediately",
        dismissed: new Set(["soon"]),
      }).map((i) => i.id),
    ).toEqual(["later"]);
  });

  it("treats a passed deadline as due within the window", () => {
    const overdue = [msg("overdue", { timing: { bucket: "now", actBy: minutes(-5) } })];
    expect(interruptionsToShow(overdue, { ...base, mode: "breaks" }).map((i) => i.id)).toEqual([
      "overdue",
    ]);
  });
});

describe("isBreak", () => {
  it("is a break when a message in the focus set was handled", () => {
    expect(isBreak(["a", "b"], ["b"])).toBe(true);
  });

  it("is not a break when nothing left, or only new messages arrived", () => {
    expect(isBreak(["a"], ["a", "c"])).toBe(false);
    expect(isBreak([], [])).toBe(false);
  });
});
