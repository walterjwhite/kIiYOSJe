/**
 * Adoption timeline — the pure planning half.
 *
 * The thesis the demo has to show is that the share of signals Directions
 * absorb rises as more Directions are in force. One week of data cannot show a
 * curve, so the seed replays the same kind of traffic over several earlier
 * weeks while the persona's Directions are adopted one batch at a time:
 * a quarter of them three weeks ago, half two weeks ago, three quarters last
 * week, and all of them in the current week (the ordinary replay).
 *
 * Nothing here decides an outcome. Every signal still goes through the real
 * pipeline and a real model; this module only says which Directions exist
 * when, and where in time a replayed signal sits.
 */

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export interface AdoptionStage {
  /** Whole weeks before the current week. */
  weeksAgo: number;
  /** Fraction of each persona's Directions in force during this week. */
  share: number;
}

/** Oldest first. The current week, with every Direction, is the ordinary replay. */
export const ADOPTION_STAGES: readonly AdoptionStage[] = [
  { weeksAgo: 3, share: 0.25 },
  { weeksAgo: 2, share: 0.5 },
  { weeksAgo: 1, share: 0.75 },
];

/**
 * Most historical signals replayed per persona per stage. Every one costs real
 * model calls, so the cap keeps the seed's duration in the same order as
 * before; the stage only needs enough traffic to give the week a rate.
 */
export const STAGE_SIGNAL_CAP = 5;

/** How many of `total` Directions are in force at `share` — at least one, never more than total. */
export function directionsInStage(total: number, share: number): number {
  if (total <= 0) return 0;
  return Math.min(total, Math.max(1, Math.ceil(total * share)));
}

/** UTC Monday 00:00 of the week containing `date` (same week rule as the coverage curve). */
function mondayUtc(date: Date): number {
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const sinceMonday = (new Date(day).getUTCDay() + 6) % 7;
  return day - sinceMonday * 24 * HOUR_MS;
}

/**
 * Where a stage's signals start: Wednesday 09:00 UTC of the week `weeksAgo`
 * before the current one. Midweek and a few hours long, so a stage lands in
 * one coverage bucket whatever weekday the demo is seeded on.
 */
export function stageAnchor(weeksAgo: number, now: Date = new Date()): Date {
  return new Date(mondayUtc(now) - weeksAgo * WEEK_MS + 2 * 24 * HOUR_MS + 9 * HOUR_MS);
}

/** The i-th signal of a stage, twenty minutes after the one before. */
export function stageSignalTime(anchor: Date, index: number): Date {
  return new Date(anchor.getTime() + index * 20 * 60 * 1000);
}

/**
 * Orders a persona's Direction files for adoption: the ones its scenario lists
 * first (the ones the persona is built around), then any others alphabetically.
 */
export function orderDirectionFiles(present: string[], preferred: string[]): string[] {
  const wanted = preferred.map((p) => p.split("/").pop() ?? p);
  const first = wanted.filter((f) => present.includes(f));
  const rest = present.filter((f) => !first.includes(f)).sort();
  return [...first, ...rest];
}

/** Marks a replayed copy of a signal so it never collides with the original. */
export function stageId(id: string, weeksAgo: number): string {
  return `${id}~w${weeksAgo}`;
}
