import { describe, expect, it } from "vitest";
import {
  type Goal,
  PRUNE_LIMIT,
  focusModeView,
  focusView,
  parseFocusFull,
  reasonText,
} from "../src/goals.js";

const g = (id: string, over: Partial<Goal> = {}): Goal => ({
  id,
  title: `Goal ${id}`,
  body: "",
  nextAction: null,
  reviewAt: null,
  escalateBy: null,
  parentId: null,
  focused: false,
  resurfaced: [],
  stale: false,
  ...over,
});
const ids = (list: Goal[]) => list.map((x) => x.id);

describe("focusView before anything is focused", () => {
  it("shows every goal and asks the operator to choose", () => {
    const v = focusView([g("a"), g("b")], false);
    expect(ids(v.shown)).toEqual(["a", "b"]);
    expect(v.choosing).toBe(true);
    expect(v.hasLater).toBe(false);
    expect(v.needsLook).toEqual([]);
  });

  it("does not ask when there are no goals at all", () => {
    expect(focusView([], false).choosing).toBe(false);
  });
});

describe("focusView with a focus set", () => {
  const goals = [
    g("a", { focused: true }),
    g("b"),
    g("c", { resurfaced: ["new_signal"] }),
    g("d", { resurfaced: ["deadline_passed"] }),
  ];

  it("shows only the focus set by default", () => {
    const v = focusView(goals, false);
    expect(ids(v.shown)).toEqual(["a"]);
    expect(v.choosing).toBe(false);
    expect(v.hasLater).toBe(true);
  });

  it("shows everything when later goals are toggled on", () => {
    expect(ids(focusView(goals, true).shown)).toEqual(["a", "b", "c", "d"]);
  });

  it("lists later goals with a reason under needs a look, deadlines first", () => {
    expect(ids(focusView(goals, false).needsLook)).toEqual(["d", "c"]);
  });

  it("shows a sub-goal of a focused goal, however deep", () => {
    const tree = [
      g("a", { focused: true }),
      g("a1", { parentId: "a" }),
      g("a2", { parentId: "a1" }),
      g("z"),
    ];
    expect(ids(focusView(tree, false).shown)).toEqual(["a", "a1", "a2"]);
  });

  it("does not list a sub-goal of a focused goal as needing a look", () => {
    const tree = [
      g("a", { focused: true }),
      g("a1", { parentId: "a", resurfaced: ["new_signal"] }),
    ];
    expect(focusView(tree, false).needsLook).toEqual([]);
  });

  it("survives a parent cycle without looping", () => {
    const cyc = [g("x", { parentId: "y", focused: true }), g("y", { parentId: "x" })];
    expect(ids(focusView(cyc, false).shown).sort()).toEqual(["x", "y"]);
  });

  it("has no later toggle when everything is in focus", () => {
    expect(focusView([g("a", { focused: true })], false).hasLater).toBe(false);
  });
});

describe("focusView pruning", () => {
  it("offers stale goals oldest first, at most three", () => {
    const goals = ["1", "2", "3", "4"].map((n, i) =>
      g(n, { stale: true, lastActivityAt: `2026-01-0${i + 1}T00:00:00.000Z` }),
    );
    const v = focusView(goals, false);
    expect(ids(v.prune)).toEqual(["1", "2", "3"]);
    expect(PRUNE_LIMIT).toBe(3);
  });

  it("does not offer a goal that is not stale", () => {
    expect(focusView([g("a")], false).prune).toEqual([]);
  });
});

describe("reasonText", () => {
  it("says why in words, joined", () => {
    expect(reasonText(["deadline_near", "new_signal"])).toBe(
      "The deadline is near · A new signal arrived",
    );
    expect(reasonText([])).toBe("");
  });
});

describe("parseFocusFull", () => {
  const body = JSON.stringify({
    error: "Focus is full (3). Move one to Later first.",
    limit: 3,
    focused: [{ id: "a", title: "Alpha" }],
  });

  it("reads the limit and the goals in focus from the server's 409", () => {
    const err = new Error(`mind API 409 /goals/d/focus: ${body}`);
    expect(parseFocusFull(err)).toEqual({ limit: 3, focused: [{ id: "a", title: "Alpha" }] });
  });

  it("returns null for any other error", () => {
    expect(parseFocusFull(new Error("mind API 500 /goals/d/focus: boom"))).toBeNull();
    expect(parseFocusFull(new Error("mind API 409 /x: {not json}"))).toBeNull();
    expect(parseFocusFull("Focus is full but no body")).toBeNull();
  });
});

describe("focusModeView", () => {
  const item = (id: string, goalId: string | null) => ({ id, goalId });

  it("shows only the focus set, its sub-goals, and their items", () => {
    const goals = [
      g("a", { focused: true }),
      g("a1", { parentId: "a" }),
      g("b"),
      g("c", { focused: true }),
    ];
    const items = [
      item("1", "a"),
      item("2", "a1"),
      item("3", "b"),
      item("4", null),
      item("5", "c"),
    ];
    const v = focusModeView(goals, items);
    expect(ids(v.goals)).toEqual(["a", "a1", "c"]);
    expect(v.items.map((i) => i.id)).toEqual(["1", "2", "5"]);
    expect(v.state).toBe("working");
  });

  it("says the focus set is done when none of its goals has an item waiting", () => {
    const v = focusModeView([g("a", { focused: true }), g("b")], [item("3", "b"), item("4", null)]);
    expect(ids(v.goals)).toEqual(["a"]);
    expect(v.items).toEqual([]);
    expect(v.state).toBe("done");
  });

  it("says nothing is focused when no goal is in focus", () => {
    const v = focusModeView([g("a"), g("b")], [item("1", "a")]);
    expect(v.goals).toEqual([]);
    expect(v.state).toBe("none-focused");
  });
});
