/**
 * Thoughts left behind by the retry bug fixed on 2026-11-26: a deferred signal whose write
 * failed on every 30-second tick, after a Thought had been written for it. Each one is a
 * Thought nothing points at. They inflate the Thought count, and so lower the
 * signals-per-Thought ratio the product is measured by.
 *
 * A Thought counts as one only when ALL hold, so nothing the operator made or used is touched:
 *   - no signal and no action refers to it, and it is no goal's parent;
 *   - it has no charter, question, or conversation;
 *   - it is not a goal and not closed;
 *   - no event names it (`thoughtId` or `goalId`): the operator did not create it by hand, link
 *     a signal to it, or act on it;
 *   - it has a Direction, which ingest always sets and a hand-made Thought may not.
 */

import { sql } from "drizzle-orm";
import type { Db } from "./db/client.js";

const ORPHAN_WHERE = sql`
  t.state in ('active', 'seedling', 'disputed')
  and t.direction_id is not null
  and not exists (select 1 from signals s where s.thought_id = t.id)
  and not exists (select 1 from actions a where a.thought_id = t.id)
  and not exists (select 1 from thoughts c where c.parent_id = t.id)
  and not exists (select 1 from charters h where h.thought_id = t.id)
  and not exists (select 1 from goal_questions q where q.thought_id = t.id)
  and not exists (select 1 from goal_conversations v where v.thought_id = t.id)
  and not exists (select 1 from named n where n.id = t.id)
`;

/**
 * Every Thought id any event names. Built once per query as a common table expression, so the
 * events are read once rather than once per Thought.
 */
const NAMED = sql`
  with named(id) as (
    select json_extract(payload, '$.thoughtId') from events
      where json_valid(payload) and json_extract(payload, '$.thoughtId') is not null
    union
    select json_extract(payload, '$.goalId') from events
      where json_valid(payload) and json_extract(payload, '$.goalId') is not null
  )
`;

export interface OrphanSummary {
  readonly count: number;
  /** By creation day (YYYY-MM-DD), oldest first. Counts only. */
  readonly byDay: ReadonlyArray<{ day: string; count: number }>;
}

export function findOrphanThoughts(db: Db): OrphanSummary {
  const byDay = db.all<{ day: string; count: number }>(
    sql`${NAMED} select substr(t.created_at, 1, 10) as day, count(*) as count from thoughts t where ${ORPHAN_WHERE} group by day order by day`,
  );
  return { count: byDay.reduce((n, d) => n + d.count, 0), byDay };
}

/** Deletes them in batches of `batch`, each in its own transaction, and records one event. Returns how many. */
export function deleteOrphanThoughts(db: Db, batch = 500): number {
  let total = 0;
  for (;;) {
    const ids = db
      .all<{ id: string }>(
        sql`${NAMED} select t.id as id from thoughts t where ${ORPHAN_WHERE} limit ${batch}`,
      )
      .map((r) => r.id);
    if (ids.length === 0) break;
    // Checked again as it is deleted, in case something started to refer to it meanwhile.
    let removed = 0;
    db.transaction((tx) => {
      for (const id of ids) {
        removed += tx.run(
          sql`${NAMED} delete from thoughts where id = ${id} and id in (select t.id from thoughts t where ${ORPHAN_WHERE})`,
        ).changes;
      }
    });
    total += removed;
    if (removed === 0) break;
  }
  if (total > 0) {
    db.run(
      sql`insert into events (id, actor, kind, payload) values (${crypto.randomUUID()}, 'user', 'thoughts.orphans_removed', ${JSON.stringify({ count: total })})`,
    );
  }
  return total;
}
