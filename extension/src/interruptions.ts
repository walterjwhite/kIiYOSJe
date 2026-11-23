/**
 * Interruptions in Focus mode: which urgent messages outside the focus set are
 * shown, and when.
 *
 * "Urgent" is the Queue's own `now` timing: a deadline passed or close. While
 * Focus mode is on, those messages are held, then shown at a break:
 * a message in the focus set handled, a goal marked done, the next focus set
 * started, or Focus mode turned off (the panel decides what is a break; `isBreak`
 * covers the first). One due within `breakThroughMinutes` is shown at once. The
 * operator's setting chooses between breaks, never (until Focus mode is off), and
 * immediately. Nothing here is pushed outside the Queue, and nothing is counted.
 */

export type InterruptionMode = "breaks" | "never" | "immediately";

export interface Interruptible {
  readonly id: string;
  readonly goalId: string | null;
  readonly queuedAt: string;
  readonly timing: { readonly bucket: string; readonly actBy: string | null };
}

/** Urgent messages outside the focus set that arrived after Focus mode started. */
export function heldUrgent<T extends Interruptible>(
  items: readonly T[],
  focusGoalIds: ReadonlySet<string>,
  since: string,
): T[] {
  return items.filter(
    (i) =>
      i.timing.bucket === "now" &&
      (i.goalId === null || !focusGoalIds.has(i.goalId)) &&
      i.queuedAt >= since,
  );
}

export interface InterruptionState {
  readonly focusGoalIds: ReadonlySet<string>;
  /** When Focus mode was turned on. */
  readonly since: string;
  readonly mode: InterruptionMode;
  readonly breakThroughMinutes: number;
  readonly now: Date;
  /** Held messages a break has let through. */
  readonly released: ReadonlySet<string>;
  /** Messages the operator set aside with Later. */
  readonly dismissed: ReadonlySet<string>;
}

function dueWithin(item: Interruptible, minutes: number, now: Date): boolean {
  if (minutes <= 0 || item.timing.actBy === null) return false;
  const at = Date.parse(item.timing.actBy);
  return !Number.isNaN(at) && at - now.getTime() <= minutes * 60_000;
}

/** The urgent messages to show in the "Arrived while you were focused" box, in Queue order. */
export function interruptionsToShow<T extends Interruptible>(
  items: readonly T[],
  state: InterruptionState,
): T[] {
  return heldUrgent(items, state.focusGoalIds, state.since).filter((i) => {
    if (state.dismissed.has(i.id)) return false;
    if (state.mode === "immediately") return true;
    if (dueWithin(i, state.breakThroughMinutes, state.now)) return true;
    return state.mode === "breaks" && state.released.has(i.id);
  });
}

/** A message that was waiting in the focus set is gone: the operator finished it. */
export function isBreak(before: readonly string[], after: readonly string[]): boolean {
  const now = new Set(after);
  return before.some((id) => !now.has(id));
}
