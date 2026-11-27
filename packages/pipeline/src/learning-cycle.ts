/**
 * One learning run, and the nightly schedule that triggers it.
 *
 * A run is: the rule-based loop (learning-loop.ts), then an optional model
 * insight (learning-insight.ts), recorded as a `learning.run` event. The
 * scheduler wakes every few minutes, and runs once per night when the clock is
 * inside the operator's window (core: learning-settings.ts, default 00:00 to
 * 04:00 local). An idle run also starts when nothing has happened for a while
 * and enough new decisions have come in since the last run (idleRunDue). A
 * manual run from the extension goes through the same function and does not use
 * up the night's scheduled run.
 */

import type { Db, LearningSettings } from "@mind/core";
import { events, isWithinLearningWindow, learningSettings, logger, newId } from "@mind/core";
import { desc, eq, sql } from "drizzle-orm";
import { writeEvalCandidates } from "./eval-candidates.js";
import { draftDirectionFromHandling, gatherHandling, handlingSummary } from "./learning-draft.js";
import { draftLearningsFromCorrections } from "./learning-from-corrections.js";
import { generateLearningInsight } from "./learning-insight.js";
import type { DirectionProposal } from "./learning-loop.js";
import {
  collectProposals,
  persistProposals,
  suppressedProposalKeys,
  windowStart,
} from "./learning-loop.js";

/**
 * Most senders drafted in one run. Each is one model call; the rest are not
 * stored, so the next run finds them again.
 */
export const MAX_DRAFTS_PER_RUN = 3;

/**
 * Replaces each "this sender matched no Direction" suggestion with a drafted
 * Direction built from how the operator handled that sender's messages. The
 * counts stay as the evidence; the draft is for the operator to review and is
 * always observe-only.
 */
export async function draftNewDirections(
  db: Db,
  proposals: readonly DirectionProposal[],
  now: Date,
): Promise<DirectionProposal[]> {
  const since = windowStart(now);
  const out: DirectionProposal[] = [];
  let drafted = 0;
  for (const p of proposals) {
    if (p.kind !== "new" || p.field !== "scope.value" || typeof p.proposedValue !== "string") {
      out.push(p);
      continue;
    }
    if (drafted >= MAX_DRAFTS_PER_RUN) continue;
    drafted += 1;
    const sender = p.proposedValue;
    const handled = gatherHandling(db, sender, since);
    const { draft, by } = await draftDirectionFromHandling(sender, handled);
    out.push({
      ...p,
      field: "direction",
      proposedValue: draft,
      rationale: `${p.evidence.total} messages from ${sender} matched no Direction in the last 7 days. ${handlingSummary(handled)}. This Direction would have handled them that way.`,
      draftedBy: by,
      signalIds: handled.map((h) => h.signalId),
    });
  }
  return out;
}

/** The nightly window part of the settings. */
type LearningWindow = Pick<LearningSettings, "windowStart" | "windowEnd">;

export type LearningTrigger = "schedule" | "idle" | "manual";

export interface LearningRun {
  at: string;
  trigger: LearningTrigger;
  proposalCount: number;
  insight: boolean;
  /** Wall-clock runtime in ms. Absent on runs recorded before this field existed. */
  durationMs?: number;
}

let activeRuns = 0;

/** True while a learning run (manual or scheduled) is in progress in this process. */
export function isLearningRunning(): boolean {
  return activeRuns > 0;
}

/** How often the scheduler checks the clock. */
const CHECK_INTERVAL_MS = 10 * 60 * 1000;
/** A scheduled run is at most once per this long, so one night never runs twice. */
const MIN_HOURS_BETWEEN_SCHEDULED = 20;

export async function runLearningCycle(
  db: Db,
  trigger: LearningTrigger,
  now: Date = new Date(),
): Promise<{ proposals: DirectionProposal[]; insight: string | null }> {
  activeRuns++;
  const started = Date.now();
  try {
    return await runCycle(db, trigger, now, started);
  } finally {
    activeRuns--;
  }
}

async function runCycle(
  db: Db,
  trigger: LearningTrigger,
  now: Date,
  started: number,
): Promise<{ proposals: DirectionProposal[]; insight: string | null }> {
  const reproposeAfterDays = learningSettings().reproposeAfterDays;
  const counted = collectProposals(db, { now, replaceNamedSender: true, reproposeAfterDays });
  const drafted = await draftNewDirections(db, counted, now);
  const notes = await draftLearningsFromCorrections(db, now, {
    suppressed: suppressedProposalKeys(db, now, reproposeAfterDays, false),
  });
  const proposals = [...drafted, ...notes];
  // A fixture candidate for each signal you pulled out of the digest. A failure here must not
  // stop the run: it is a side product.
  try {
    await writeEvalCandidates(db);
  } catch (err) {
    logger.warn(
      { error: err instanceof Error ? err.message : "unknown" },
      "eval candidates: skipped",
    );
  }
  persistProposals(db, proposals);
  const insight = await generateLearningInsight(proposals);
  const at = now.toISOString();

  if (insight) {
    db.insert(events)
      .values({
        id: newId(),
        actor: "system",
        kind: "learning.insight",
        payload: JSON.stringify({ at, insight, proposalCount: proposals.length }),
      })
      .run();
  }
  const run: LearningRun = {
    at,
    trigger,
    proposalCount: proposals.length,
    insight: insight !== null,
    durationMs: Date.now() - started,
  };
  db.insert(events)
    .values({ id: newId(), actor: "system", kind: "learning.run", payload: JSON.stringify(run) })
    .run();
  return { proposals, insight };
}

/** The most recent run, optionally only scheduled ones. Null when none. */
export function lastLearningRun(db: Db, trigger?: LearningTrigger): LearningRun | null {
  const rows = db
    .select({ payload: events.payload })
    .from(events)
    .where(eq(events.kind, "learning.run"))
    .orderBy(desc(events.at))
    .limit(50)
    .all();
  for (const row of rows) {
    try {
      const run = JSON.parse(row.payload) as LearningRun;
      if (!trigger || run.trigger === trigger) return run;
    } catch {
      /* skip an unreadable row */
    }
  }
  return null;
}

/** True when a scheduled run is due: inside the window and none in the last 20 hours. */
export function scheduledRunDue(db: Db, now: Date, settings: LearningWindow): boolean {
  if (!isWithinLearningWindow(now, settings)) return false;
  const last = lastLearningRun(db, "schedule");
  if (!last) return true;
  return now.getTime() - Date.parse(last.at) >= MIN_HOURS_BETWEEN_SCHEDULED * 3_600_000;
}

/** Events that are the operator's decisions, counted toward an idle run. */
/** What counts as a new decision for the idle trigger: everything the loop and the correction notes learn from. */
const DECISION_KINDS = [
  "action.sent",
  "action.discarded",
  "action.edited",
  "signal.reclassified",
  "signal.unfiled",
];

/**
 * True when an idle run is due: the switch is on, no run in the last
 * minGapMinutes (any trigger), nothing happened for idleMinutes, and at least
 * minNewDecisions decisions came in since the last run. The loop's own
 * `learning.*` and `direction.proposal` events do not count as activity.
 */
export function idleRunDue(db: Db, now: Date, settings: LearningSettings): boolean {
  if (!settings.idleEnabled) return false;
  const last = lastLearningRun(db);
  if (last && now.getTime() - Date.parse(last.at) < settings.minGapMinutes * 60_000) return false;

  const newest = db
    .select({ at: sql<string | null>`max(${events.at})` })
    .from(events)
    .where(sql`${events.kind} not like 'learning.%' and ${events.kind} != 'direction.proposal'`)
    .get();
  if (newest?.at && now.getTime() - Date.parse(newest.at) < settings.idleMinutes * 60_000) {
    return false;
  }

  const since = last?.at ?? new Date(0).toISOString();
  const counted = db
    .select({ n: sql<number>`count(*)` })
    .from(events)
    .where(
      sql`${events.kind} in (${sql.join(
        DECISION_KINDS.map((k) => sql`${k}`),
        sql`, `,
      )}) and ${events.at} > ${since}`,
    )
    .get();
  return (counted?.n ?? 0) >= settings.minNewDecisions;
}

export function startLearningLoop(db: Db, checkIntervalMs = CHECK_INTERVAL_MS): NodeJS.Timeout {
  let running = false;
  const tick = async () => {
    if (running) return;
    const now = new Date();
    const settings = learningSettings();
    const trigger: LearningTrigger | null = scheduledRunDue(db, now, settings)
      ? "schedule"
      : idleRunDue(db, now, settings)
        ? "idle"
        : null;
    if (!trigger || isLearningRunning()) return;
    running = true;
    try {
      await runLearningCycle(db, trigger, now);
    } catch (err) {
      logger.error({ err }, "learning loop: error");
    } finally {
      running = false;
    }
  };
  // Check once at startup too: a server started inside the window should not wait 10 minutes.
  void tick();
  return setInterval(() => void tick(), checkIntervalMs);
}
