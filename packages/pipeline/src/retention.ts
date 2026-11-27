/**
 * Signal body retention job.
 *
 * Redacts the body of signals older than retentionDays() that have not already
 * been redacted. Charter turns and drafts are personal data too (requirement 5.5
 * of the goal-charter spec), so they age out under the same setting: what stays
 * is the row, the status and the event, and after acceptance the files.
 *
 * Runs once immediately, then on a configurable interval (default 6 hours).
 */

import type { Db } from "@mind/core";
import { actions, charters, events, logger, newId, retentionDays, signals } from "@mind/core";
import { and, isNotNull, lt, notLike, sql } from "drizzle-orm";

const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours

interface RetainedTurn {
  at?: string;
  author?: string;
  kind?: string;
  text?: string;
}

/**
 * Replaces the text of stale charter turns with the redaction marker and drops
 * the draft. The turns keep their author and time so the panel can still show
 * that an exchange happened, without showing what was said.
 */
function redactStaleCharters(db: Db, cutoff: string, marker: string): number {
  let count = 0;
  for (const row of db.select().from(charters).where(lt(charters.updatedAt, cutoff)).all()) {
    let turns: RetainedTurn[] = [];
    try {
      const parsed: unknown = JSON.parse(row.turns);
      if (Array.isArray(parsed)) turns = parsed as RetainedTurn[];
    } catch {
      // An unreadable blob cannot be shown to be redacted, so it is replaced.
    }
    const holdsText = turns.some((t) => typeof t.text !== "string" || !t.text.startsWith(marker));
    if (!holdsText && !row.draft) continue;

    db.update(charters)
      .set({ turns: JSON.stringify(turns.map((t) => ({ ...t, text: marker }))), draft: null })
      .where(sql`${charters.id} = ${row.id}`)
      .run();
    count += 1;
  }

  if (count > 0) {
    db.insert(events)
      .values({
        id: newId(),
        actor: "system",
        kind: "charters.redacted",
        payload: JSON.stringify({ count }),
      })
      .run();
  }
  return count;
}

export function runRetention(db: Db): void {
  const days = retentionDays();
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const redactedPrefix = "[redacted";
  const marker = `[redacted after ${days}d]`;

  // Find signals older than the retention window whose body has not been redacted.
  const stale = db
    .select({ id: signals.id })
    .from(signals)
    .where(and(lt(signals.receivedAt, cutoff), notLike(signals.body, `${redactedPrefix}%`)))
    .all();

  const count = stale.length;

  for (const row of stale) {
    db.update(signals).set({ body: marker }).where(sql`${signals.id} = ${row.id}`).run();
  }

  if (count > 0) {
    db.insert(events)
      .values({
        id: newId(),
        actor: "system",
        kind: "signals.redacted",
        payload: JSON.stringify({ count }),
      })
      .run();
  }

  const charterCount = redactStaleCharters(db, cutoff, marker);

  // The first draft kept for learning from corrections is message-derived text too. A draft still
  // waiting for approval keeps it: its presence is what says "edited, approve again" (actions.ts).
  // The marker replaces the text, so the field stays non-null and the rule still holds.
  db.update(actions)
    .set({ originalBody: marker })
    .where(
      and(
        isNotNull(actions.originalBody),
        notLike(actions.originalBody, `${redactedPrefix}%`),
        lt(actions.createdAt, cutoff),
      ),
    )
    .run();

  if (count === 0 && charterCount === 0) {
    logger.info({ retentionDays: days }, "retention: nothing to redact");
    return;
  }

  logger.info({ count, charterCount, retentionDays: days }, "retention: redacted stale text");
}

export function startRetentionJob(db: Db, intervalMs = DEFAULT_INTERVAL_MS): NodeJS.Timeout {
  runRetention(db);
  return setInterval(() => runRetention(db), intervalMs);
}
