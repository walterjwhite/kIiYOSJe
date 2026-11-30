/**
 * Rules for the Goal focus set. Pure: no I/O, no clock of its own.
 * See `.kiro/specs/focus-and-triage`.
 *
 * A Goal in focus has `focusedAt` set; every other Goal is Later. A Later Goal
 * resurfaces for a reason that can be stated in words, and a Goal nobody has touched
 * for a long time is offered back once.
 */

const DAY_MS = 86_400_000;

export interface GoalFacts {
  readonly id: string;
  readonly focusedAt: string | null;
  /** Last time the operator touched the Goal (edit, focus, keep). */
  readonly updatedAt: string;
  readonly reviewAt: string | null;
  readonly escalateBy: string | null;
  /** Receipt time of the newest signal linked to the Goal, or null. */
  readonly lastSignalAt: string | null;
  /** `at` of the Goal's newest `agent.goal_activity` event, any phase, or null. */
  readonly lastAgentAt?: string | null;
}

export type ResurfaceReason = "new_signal" | "deadline_passed" | "deadline_near" | "review_due";

const time = (iso: string | null): number | null => {
  if (iso === null) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};

/** Why a Goal deserves a look now, in a fixed order. Empty when it does not. */
export function resurfaceReasons(
  goal: GoalFacts,
  now: Date,
  deadlineDays: number,
): ResurfaceReason[] {
  const reasons: ResurfaceReason[] = [];
  const touched = time(goal.updatedAt);
  const signal = time(goal.lastSignalAt);
  if (signal !== null && (touched === null || signal > touched)) reasons.push("new_signal");

  const deadline = time(goal.escalateBy);
  if (deadline !== null) {
    if (deadline <= now.getTime()) reasons.push("deadline_passed");
    else if (deadline - now.getTime() <= deadlineDays * DAY_MS) reasons.push("deadline_near");
  }

  const review = time(goal.reviewAt);
  if (review !== null && review <= now.getTime()) reasons.push("review_due");
  return reasons;
}

/** The later of the last touch, the newest linked signal, and the newest agent report. */
export function lastActivityAt(goal: GoalFacts): string {
  const touched = time(goal.updatedAt) ?? 0;
  const signal = time(goal.lastSignalAt) ?? 0;
  const agent = time(goal.lastAgentAt ?? null) ?? 0;
  return new Date(Math.max(touched, signal, agent)).toISOString();
}

export function isStale(goal: GoalFacts, now: Date, staleDays: number): boolean {
  return now.getTime() - Date.parse(lastActivityAt(goal)) > staleDays * DAY_MS;
}

export type FocusCheck = { ok: true } | { ok: false; focused: string[] };

/**
 * Whether `goalId` may join the focus set. A Goal already in it is always allowed.
 * When the set is full, the ids in it are returned so the operator can pick one to
 * move to Later.
 */
export function canFocus(goals: readonly GoalFacts[], goalId: string, limit: number): FocusCheck {
  const inFocus = goals.filter((g) => g.focusedAt !== null);
  if (inFocus.some((g) => g.id === goalId)) return { ok: true };
  if (inFocus.length < limit) return { ok: true };
  return { ok: false, focused: inFocus.map((g) => g.id) };
}
