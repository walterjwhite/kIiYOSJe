/**
 * Learning loop — P5.
 *
 * Runs nightly (see learning-cycle.ts). Analyses the last 7 days of override
 * data and produces DirectionProposal records stored in the events table
 * (kind='direction.proposal'). They are never applied automatically; the
 * operator accepts or rejects via the extension or the API.
 *
 * Because every run looks at the same 7-day window, a proposal is only stored
 * when it is not already pending and was not accepted or rejected recently
 * (REPROPOSE_AFTER_DAYS). Spec: learning-loop-metrics, requirement 4.4.
 *
 * Three proposal kinds:
 *   narrow   — direction was overridden >20 % → raise confidenceMin
 *   widen    — direction was approved repeatedly (sent ≥ 3, override rate < 10 %) → lower confidenceMin or promote autonomy
 *   new      — ≥ 3 unmatched signals share a sender or topic pattern → propose a new direction
 *   learning — ≥ 3 corrections for one Direction → a drafted learnings/*.md note
 *              (learning-from-corrections.ts)
 */

import type { Db } from "@mind/core";
import { actions, directions, events, logger, newId, signals } from "@mind/core";
import { eq, inArray, sql } from "drizzle-orm";

export interface DirectionProposal {
  kind: "narrow" | "widen" | "new" | "learning";
  directionId: string | null; // null for 'new' proposals
  field: string;
  currentValue: unknown;
  proposedValue: unknown;
  rationale: string;
  evidence: {
    total: number;
    discarded: number;
    sent: number;
    overrideRate: number;
  };
  /**
   * Where the proposal came from. The nightly loop counts decisions; a goal
   * charter records operator intent. The proposals view labels them differently
   * so an intent-derived proposal is never shown as counted evidence.
   */
  source?: "loop" | "charter";
  /** Charter that produced this proposal. Suppression keys on it, not on the Direction. */
  charterId?: string;
  /** For a drafted Direction: who wrote its wording, the configured model or the rule-based fallback. */
  draftedBy?: "model" | "rules";
  /** For a drafted Direction: the signals it was drafted from (ids only, no content). */
  signalIds?: string[];
}

const WINDOW_DAYS = 7;
const MIN_SAMPLE = 3;
const NARROW_THRESHOLD = 0.2; // override rate above this → narrow
const WIDEN_THRESHOLD = 0.1; // override rate below this AND sent >= MIN_SAMPLE → widen
const NEW_DIR_SIGNALS = 3; // unmatched signals from same sender → propose new direction
/** A proposal the operator accepted or rejected is not proposed again for this long. */
export const REPROPOSE_AFTER_DAYS = 30;

export interface LearningLoopOptions {
  /** Days a resolved (accepted or rejected) proposal suppresses an identical one. */
  reproposeAfterDays?: number;
  /** Injected clock for tests. */
  now?: Date;
  /**
   * A pending "new Direction" suggestion that only names a sender (the old
   * form) does not suppress a new one for that sender, so it can be replaced by
   * a drafted Direction. The caller then supersedes it (`persistProposals`).
   */
  replaceNamedSender?: boolean;
}

/** Start of the window every run looks at. */
export function windowStart(now: Date): string {
  return new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString();
}

/** The sender a "new Direction" suggestion is about, whatever form it takes. */
function newSender(p: DirectionProposal): string | null {
  if (p.kind !== "new" || p.charterId) return null;
  if (typeof p.proposedValue === "string") return p.proposedValue;
  const scope = (p.proposedValue as { scope?: { kind?: unknown; value?: unknown } } | null)?.scope;
  return scope?.kind === "person" && typeof scope.value === "string" ? scope.value : null;
}

/**
 * Identity of a proposal: the same change to the same Direction. A suggestion
 * for a new Direction for a sender has one identity whether it names the sender
 * or carries a drafted Direction, so drafting does not reopen a rejected one.
 */
export function proposalKey(p: DirectionProposal): string {
  const sender = newSender(p);
  if (sender !== null) return `new|person:${sender}`;
  // One note per Direction: its wording changes every run, so the text cannot be the key.
  if (p.kind === "learning") return `learning|${p.directionId ?? ""}`;
  return [p.kind, p.directionId ?? "", p.field, JSON.stringify(p.proposedValue)].join("|");
}

/** True for the old form of a new-Direction suggestion: it names a sender and nothing more. */
function isNamedSender(p: DirectionProposal): boolean {
  return p.kind === "new" && p.field === "scope.value" && typeof p.proposedValue === "string";
}

/**
 * Keys that must not be proposed again: anything still pending, plus anything
 * resolved within the cooldown.
 */
export function suppressedProposalKeys(
  db: Db,
  now: Date,
  reproposeAfterDays: number,
  replaceNamedSender: boolean,
): Set<string> {
  const cutoff = new Date(now.getTime() - reproposeAfterDays * 86_400_000).toISOString();
  const rows = db
    .select({ id: events.id, at: events.at, kind: events.kind, payload: events.payload })
    .from(events)
    .where(inArray(events.kind, ["direction.proposal", "direction.proposal.resolved"]))
    .all();

  const resolvedAt = new Map<string, string>();
  for (const e of rows) {
    if (e.kind !== "direction.proposal.resolved") continue;
    try {
      const id = (JSON.parse(e.payload) as { proposalEventId?: unknown }).proposalEventId;
      if (typeof id === "string") resolvedAt.set(id, e.at);
    } catch {
      /* an unreadable resolution suppresses nothing */
    }
  }

  const keys = new Set<string>();
  for (const e of rows) {
    if (e.kind !== "direction.proposal") continue;
    const resolved = resolvedAt.get(e.id);
    if (resolved !== undefined && resolved < cutoff) continue;
    try {
      const proposal = JSON.parse(e.payload) as DirectionProposal;
      if (replaceNamedSender && resolved === undefined && isNamedSender(proposal)) continue;
      keys.add(proposalKey(proposal));
    } catch {
      /* skip */
    }
  }
  return keys;
}

/** Pending suggestions that only name this sender (the old form), as event ids. */
function pendingNamedSenderEvents(db: Db, sender: string): string[] {
  const rows = db
    .select({ id: events.id, kind: events.kind, payload: events.payload })
    .from(events)
    .where(inArray(events.kind, ["direction.proposal", "direction.proposal.resolved"]))
    .all();
  const resolved = new Set<string>();
  for (const e of rows) {
    if (e.kind !== "direction.proposal.resolved") continue;
    try {
      const id = (JSON.parse(e.payload) as { proposalEventId?: unknown }).proposalEventId;
      if (typeof id === "string") resolved.add(id);
    } catch {
      /* skip */
    }
  }
  const ids: string[] = [];
  for (const e of rows) {
    if (e.kind !== "direction.proposal" || resolved.has(e.id)) continue;
    try {
      const p = JSON.parse(e.payload) as DirectionProposal;
      if (isNamedSender(p) && p.proposedValue === sender) ids.push(e.id);
    } catch {
      /* skip */
    }
  }
  return ids;
}

/**
 * The proposals this run would make, not yet stored: the counting rules, minus
 * anything already pending or resolved recently, and repeats within the run.
 */
export function collectProposals(db: Db, options: LearningLoopOptions = {}): DirectionProposal[] {
  const now = options.now ?? new Date();
  const since = windowStart(now);
  const proposals: DirectionProposal[] = [];

  // ── Narrow / widen existing directions ───────────────────────────────────
  const dirs = db.select().from(directions).all();

  for (const dir of dirs) {
    if (dir.id === "system/catch-all") continue; // never tune the fallback this way

    const stats = directionStats(db, dir.id, since);
    if (stats.total < MIN_SAMPLE) continue;

    if (stats.overrideRate > NARROW_THRESHOLD) {
      // Raise confidenceMin by 0.05, capped at 0.95
      const current = dir.confidenceMin;
      const proposed = Math.min(0.95, Math.round((current + 0.05) * 100) / 100);
      if (proposed !== current) {
        proposals.push({
          kind: "narrow",
          source: "loop",
          directionId: dir.id,
          field: "confidenceMin",
          currentValue: current,
          proposedValue: proposed,
          rationale: `Override rate ${(stats.overrideRate * 100).toFixed(0)}% over ${stats.total} actions exceeds ${(NARROW_THRESHOLD * 100).toFixed(0)}% threshold.`,
          evidence: stats,
        });
      }
    } else if (stats.overrideRate < WIDEN_THRESHOLD && stats.sent >= MIN_SAMPLE) {
      // Direction performing well — consider widening autonomy
      if (dir.autonomy === "observe") {
        proposals.push({
          kind: "widen",
          source: "loop",
          directionId: dir.id,
          field: "autonomy",
          currentValue: "observe",
          proposedValue: "draft",
          rationale: `Override rate ${(stats.overrideRate * 100).toFixed(0)}% and ${stats.sent} approved sends in window suggest safe to draft.`,
          evidence: stats,
        });
      } else if (dir.autonomy === "draft") {
        proposals.push({
          kind: "widen",
          source: "loop",
          directionId: dir.id,
          field: "autonomy",
          currentValue: "draft",
          proposedValue: "send",
          rationale: `Override rate ${(stats.overrideRate * 100).toFixed(0)}% and ${stats.sent} approved sends in window suggest safe to send autonomously.`,
          evidence: stats,
        });
      } else if (dir.confidenceMin > 0.6) {
        // Already at send autonomy — lower the confidence bar slightly
        const current = dir.confidenceMin;
        const proposed = Math.max(0.6, Math.round((current - 0.05) * 100) / 100);
        if (proposed !== current) {
          proposals.push({
            kind: "widen",
            directionId: dir.id,
            field: "confidenceMin",
            currentValue: current,
            proposedValue: proposed,
            rationale: `Consistent approval with override rate ${(stats.overrideRate * 100).toFixed(0)}% suggests lowering confidence threshold is safe.`,
            evidence: stats,
          });
        }
      }
    }
  }

  // ── Propose new directions from unmatched signal clusters ────────────────
  const unmatchedProposals = proposeFromUnmatched(db, since);
  proposals.push(...unmatchedProposals);

  // Drop what is already pending or was resolved recently, and repeats within this run.
  const seen = suppressedProposalKeys(
    db,
    now,
    options.reproposeAfterDays ?? REPROPOSE_AFTER_DAYS,
    options.replaceNamedSender ?? false,
  );
  const fresh: DirectionProposal[] = [];
  for (const p of proposals) {
    const key = proposalKey(p);
    if (seen.has(key)) continue;
    seen.add(key);
    fresh.push(p);
  }
  logger.info(
    { count: fresh.length, suppressed: proposals.length - fresh.length },
    "learning loop: proposals generated",
  );
  return fresh;
}

/**
 * Stores each proposal as an event so the operator can review it. A drafted
 * Direction for a sender replaces a pending suggestion that only named that
 * sender: the old one is marked superseded, so there is one suggestion, not two.
 */
export function persistProposals(db: Db, proposals: readonly DirectionProposal[]): void {
  for (const p of proposals) {
    const sender = newSender(p);
    if (sender !== null && !isNamedSender(p)) {
      for (const oldId of pendingNamedSenderEvents(db, sender)) {
        db.insert(events)
          .values({
            id: newId(),
            actor: "system",
            kind: "direction.proposal.resolved",
            payload: JSON.stringify({ proposalEventId: oldId, resolution: "superseded" }),
          })
          .run();
      }
    }
    db.insert(events)
      .values({
        id: newId(),
        actor: "system",
        kind: "direction.proposal",
        payload: JSON.stringify(p),
      })
      .run();
  }
}

/** Collects and stores this run's counted proposals. The sender-only form of "new" stays as is. */
export function runLearningLoop(db: Db, options: LearningLoopOptions = {}): DirectionProposal[] {
  const fresh = collectProposals(db, options);
  persistProposals(db, fresh);
  return fresh;
}

function directionStats(
  db: Db,
  directionId: string,
  since: string,
): { total: number; discarded: number; sent: number; overrideRate: number } {
  const rows = db
    .select({ status: actions.status })
    .from(actions)
    .innerJoin(signals, eq(actions.signalId, signals.id))
    .where(
      sql`${signals.directionId} = ${directionId}
          and ${actions.createdAt} >= ${since}
          and ${actions.status} in ('proposed','sent','discarded')`,
    )
    .all();

  const total = rows.length;
  const discarded = rows.filter((r) => r.status === "discarded").length;
  const sent = rows.filter((r) => r.status === "sent").length;
  return {
    total,
    discarded,
    sent,
    overrideRate: total > 0 ? discarded / total : 0,
  };
}

function proposeFromUnmatched(db: Db, since: string): DirectionProposal[] {
  // Find signals where directionId IS NULL or directionId = catch-all
  // that accumulated ≥ NEW_DIR_SIGNALS from the same sender.
  const rows = db
    .select({
      sender: signals.sender,
      count: sql<number>`count(*) as count`,
    })
    .from(signals)
    .where(
      sql`(${signals.directionId} is null or ${signals.directionId} = 'system/catch-all')
          and ${signals.receivedAt} >= ${since}`,
    )
    .groupBy(signals.sender)
    .having(sql`count(*) >= ${NEW_DIR_SIGNALS}`)
    .all();

  return rows.map((row) => ({
    kind: "new" as const,
    source: "loop",
    directionId: null,
    field: "scope.value",
    currentValue: null,
    proposedValue: row.sender,
    rationale: `${row.count} unmatched signals from ${row.sender} in the last ${WINDOW_DAYS} days. Consider adding a person-scoped direction.`,
    evidence: { total: row.count, discarded: 0, sent: 0, overrideRate: 0 },
  }));
}
