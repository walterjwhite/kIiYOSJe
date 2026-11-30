/**
 * Goal helpers for the Queue. Pure, no vscode import, unit-tested.
 *
 * A Goal is a Thought in the "goal" state. A Queue item is linked to a Goal
 * when the server reports a `goalId` for it.
 */

import { esc } from "./escape-html.js";
import { ago } from "./format.js";

export interface Goal {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly nextAction: string | null;
  readonly reviewAt: string | null;
  readonly escalateBy: string | null;
  /** The goal this one is a sub-goal of, or null for a top-level goal. */
  readonly parentId: string | null;
  /** In the focus set. Absent when the server did not say. */
  readonly focused?: boolean;
  /** Why a Later goal deserves a look now. */
  readonly resurfaced?: readonly ResurfaceReason[];
  /** No activity for the stale period: offer it back with "still want this?". */
  readonly stale?: boolean;
  readonly lastActivityAt?: string;
  /** An agent reported started/heartbeat on this goal recently. Display only. */
  readonly agentActivity?: { readonly agent: string; readonly since: string } | null;
}

export type ResurfaceReason = "new_signal" | "deadline_passed" | "deadline_near" | "review_due";

const REASON_TEXT: Record<ResurfaceReason, string> = {
  new_signal: "A new signal arrived",
  deadline_passed: "The deadline has passed",
  deadline_near: "The deadline is near",
  review_due: "Review date reached",
};

/** Words for why a Later goal came back, in the order the server gave them. */
export function reasonText(reasons: readonly ResurfaceReason[]): string {
  return reasons.map((r) => REASON_TEXT[r]).join(" · ");
}

export interface Linkable {
  readonly goalId: string | null;
}

export type GoalFlag = "overdue" | "review";

export const unlinkedItems = <T extends Linkable>(items: readonly T[]): T[] =>
  items.filter((i) => i.goalId === null);

export const itemsForGoal = <T extends Linkable>(items: readonly T[], goalId: string): T[] =>
  items.filter((i) => i.goalId === goalId);

/** What needs attention on a goal itself: its deadline passed, or it is due for review. */
export function goalFlags(goal: Pick<Goal, "reviewAt" | "escalateBy">, now: Date): GoalFlag[] {
  const flags: GoalFlag[] = [];
  const passed = (iso: string | null) =>
    iso !== null && !Number.isNaN(Date.parse(iso)) && Date.parse(iso) <= now.getTime();
  if (passed(goal.escalateBy)) flags.push("overdue");
  if (passed(goal.reviewAt)) flags.push("review");
  return flags;
}

/**
 * The flag chips on a Queue goal card: Overdue, Review due, and — while the
 * server reports fresh agent activity — "Agent working" with the agent's name
 * and last report in the tooltip. Pure HTML; the panel styles `.flag.agent`.
 */
export function goalFlagChips(
  goal: Pick<Goal, "reviewAt" | "escalateBy" | "agentActivity">,
  now: Date,
): string {
  const chips = goalFlags(goal, now).map(
    (f) => `<span class="flag ${f}">${f === "overdue" ? "Overdue" : "Review due"}</span>`,
  );
  if (goal.agentActivity) {
    chips.push(
      `<span class="flag agent" title="${esc(`${goal.agentActivity.agent} — last reported ${ago(goal.agentActivity.since, now.getTime())}`)}">Agent working</span>`,
    );
  }
  return chips.join(" ");
}

/** Overdue goals first, then review-due, then the rest alphabetically. Does not mutate its input. */
export function sortGoals<T extends Goal>(goals: readonly T[], now: Date): T[] {
  const rank = (g: T) => {
    const f = goalFlags(g, now);
    return f.includes("overdue") ? 0 : f.includes("review") ? 1 : 2;
  };
  return [...goals].sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
}

/**
 * Whether `goalId` may become a sub-goal of `parentId` (null = top level).
 * Refuses unknown goals, no-op moves, and any parent that is the goal itself
 * or one of its descendants, which would create a cycle.
 */
export function canMoveUnder(
  goals: readonly Goal[],
  goalId: string,
  parentId: string | null,
): boolean {
  const byId = new Map(goals.map((g) => [g.id, g]));
  const moving = byId.get(goalId);
  if (!moving) return false;
  if ((moving.parentId ?? null) === parentId) return false;
  if (parentId === null) return true;
  if (!byId.has(parentId)) return false;
  const seen = new Set<string>();
  for (let cursor: string | null = parentId; cursor !== null; ) {
    if (cursor === goalId || seen.has(cursor)) return false;
    seen.add(cursor);
    // An ancestor that is no longer an open goal ends the chain.
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return true;
}

export interface GoalNode<T extends Goal> {
  readonly goal: T;
  /** 0 for a top-level goal, 1 for its sub-goals, and so on. */
  readonly depth: number;
}

/**
 * Goals in display order: each goal is followed by its sub-goals (recursively),
 * siblings sorted by `sortGoals`. A goal whose parent is not in the list (the
 * parent was closed or parked) is shown top-level. Goals caught in a parent
 * cycle are still shown, top-level, so none can disappear.
 */
export function goalTree<T extends Goal>(goals: readonly T[], now: Date): GoalNode<T>[] {
  const ids = new Set(goals.map((g) => g.id));
  const childrenOf = new Map<string | null, T[]>();
  for (const g of goals) {
    const key =
      g.parentId !== null && ids.has(g.parentId) && g.parentId !== g.id ? g.parentId : null;
    childrenOf.set(key, [...(childrenOf.get(key) ?? []), g]);
  }
  const out: GoalNode<T>[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const g of sortGoals(childrenOf.get(parent) ?? [], now)) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      out.push({ goal: g, depth });
      walk(g.id, depth + 1);
    }
  };
  walk(null, 0);
  // Anything unreached sits in a cycle; show it rather than lose it.
  for (const g of sortGoals(goals, now)) {
    if (!seen.has(g.id)) {
      seen.add(g.id);
      out.push({ goal: g, depth: 0 });
      walk(g.id, 1);
    }
  }
  return out;
}

/** Most "still want this?" cards shown at once. */
export const PRUNE_LIMIT = 3;

export interface FocusView<T extends Goal> {
  /** Goals to list as the main set: the focus set and its sub-goals, or all of them. */
  readonly shown: T[];
  /** Later goals that deserve a look, with the reasons on each. */
  readonly needsLook: T[];
  /** Stale goals offered back, oldest activity first. */
  readonly prune: T[];
  /** Whether any goal is outside `shown`, so the "later" toggle is worth offering. */
  readonly hasLater: boolean;
  /** No goal has been focused yet: everything is shown and the operator is asked to choose. */
  readonly choosing: boolean;
}

const REASON_RANK: Record<ResurfaceReason, number> = {
  deadline_passed: 0,
  deadline_near: 1,
  review_due: 2,
  new_signal: 3,
};

/**
 * What the Queue lists. Goals in focus come first with their sub-goals. Later
 * goals are hidden unless `showLater`, except those with a reason to come back.
 * Before anything has been focused every goal is shown, so existing goals do not
 * vanish. Never returns a count of hidden goals: only whether any exist.
 */
export function focusView<T extends Goal>(goals: readonly T[], showLater: boolean): FocusView<T> {
  const prune = goals
    .filter((g) => g.stale === true)
    .sort((a, b) => (a.lastActivityAt ?? "").localeCompare(b.lastActivityAt ?? ""))
    .slice(0, PRUNE_LIMIT);

  if (!goals.some((g) => g.focused === true)) {
    return { shown: [...goals], needsLook: [], prune, hasLater: false, choosing: goals.length > 0 };
  }

  const byId = new Map(goals.map((g) => [g.id, g]));
  const inFocus = (g: T): boolean => {
    const seen = new Set<string>();
    for (let cursor: T | undefined = g; cursor && !seen.has(cursor.id); ) {
      if (cursor.focused === true) return true;
      seen.add(cursor.id);
      cursor = cursor.parentId === null ? undefined : byId.get(cursor.parentId);
    }
    return false;
  };

  const focused = goals.filter(inFocus);
  const later = goals.filter((g) => !inFocus(g));
  const needsLook = later
    .filter((g) => (g.resurfaced?.length ?? 0) > 0)
    .sort(
      (a, b) =>
        Math.min(...(a.resurfaced ?? []).map((r) => REASON_RANK[r])) -
          Math.min(...(b.resurfaced ?? []).map((r) => REASON_RANK[r])) ||
        a.title.localeCompare(b.title),
    );
  return {
    shown: showLater ? [...goals] : focused,
    needsLook,
    prune,
    hasLater: later.length > 0,
    choosing: false,
  };
}

/** The 409 the server sends when the focus set is full: its limit and who is in it. */
export function parseFocusFull(
  err: unknown,
): { limit: number; focused: { id: string; title: string }[] } | null {
  const text = String(err);
  const start = text.indexOf("{");
  if (start < 0 || !text.includes("Focus is full")) return null;
  try {
    const body = JSON.parse(text.slice(start)) as {
      limit?: number;
      focused?: { id: string; title: string }[];
    };
    if (typeof body.limit !== "number" || !Array.isArray(body.focused)) return null;
    return { limit: body.limit, focused: body.focused };
  } catch {
    return null;
  }
}
