/**
 * Removing a bad signal from the demo database.
 *
 * The demo is a sandbox and gets hand-made traffic in it — a probe posted to
 * `/signals` to check live updates, a malformed fixture, a message typed in to
 * see how a Direction reacts. The API has no "delete a signal" route (undo only
 * returns a decided signal to `new`), so without this such a signal stays in
 * the Queue, the Digest, the metrics and the event screens for the life of the
 * demo database.
 *
 * This deletes the row outright, with the rows that belong to it — its
 * actions, its events, and its place in the Queue order/plan — so counts read
 * as if it never arrived. A Thought it was filed into is left alone (that is
 * the goal's own record, not the signal's), and so is anything else that only
 * mentions it by id.
 *
 * Demo only. Callers must have checked the database is a `demo.db`
 * (`assertDemoDbPath`), the same guard every other demo command uses.
 */

import { actions, charters, type Db, events, queueOrder, queuePlan, signals } from "@mind/core";
import { eq, sql } from "drizzle-orm";

/** Which signals to remove: one by id or dedupe key, or every signal from one sender. */
export type DemoSignalSelector = { ref: string } | { sender: string };

export interface RemovedSignal {
  readonly id: string;
  readonly sender: string;
  readonly subject: string | null;
  readonly disposition: string;
  /** Rows deleted with it. */
  readonly actions: number;
  readonly events: number;
  /** The Thought it was filed into, which keeps its row. */
  readonly thoughtId: string | null;
}

const COLUMNS = {
  id: signals.id,
  sender: signals.sender,
  subject: signals.subject,
  disposition: signals.disposition,
  thoughtId: signals.thoughtId,
};

/** The signals a selector names. Dedupe keys are unique; an id is exact. */
export function findDemoSignals(db: Db, selector: DemoSignalSelector): string[] {
  const rows =
    "ref" in selector
      ? db
          .select({ id: signals.id })
          .from(signals)
          .where(sql`${signals.id} = ${selector.ref} or ${signals.dedupeKey} = ${selector.ref}`)
          .all()
      : db
          .select({ id: signals.id })
          .from(signals)
          .where(sql`lower(${signals.sender}) = lower(${selector.sender.trim()})`)
          .all();
  return rows.map((row) => row.id);
}

/**
 * Deletes the signals a selector names. Returns what went, one entry per
 * signal; an empty array means nothing matched.
 */
export function removeDemoSignals(db: Db, selector: DemoSignalSelector): RemovedSignal[] {
  const ids = findDemoSignals(db, selector);
  if (ids.length === 0) return [];

  const removed: RemovedSignal[] = [];
  db.transaction((tx) => {
    for (const id of ids) {
      const row = tx.select(COLUMNS).from(signals).where(eq(signals.id, id)).get();
      if (!row) continue;

      const actionCount =
        tx
          .select({ count: sql<number>`count(*)` })
          .from(actions)
          .where(eq(actions.signalId, id))
          .get()?.count ?? 0;
      // Events name the signal in their payload (JSON), not in a column.
      const eventMatch = sql`json_extract(${events.payload}, '$.signalId') = ${id}`;
      const eventCount =
        tx.select({ count: sql<number>`count(*)` }).from(events).where(eventMatch).get()?.count ??
        0;

      // charters.signal_id is a foreign key: a charter is the goal's, not the
      // signal's, so it keeps its row and loses the link.
      tx.update(charters).set({ signalId: null }).where(eq(charters.signalId, id)).run();
      tx.delete(actions).where(eq(actions.signalId, id)).run();
      tx.delete(events).where(eventMatch).run();
      tx.delete(queueOrder)
        .where(eq(queueOrder.itemId, `signal:${id}`))
        .run();
      tx.delete(queuePlan)
        .where(eq(queuePlan.itemId, `signal:${id}`))
        .run();
      tx.delete(signals).where(eq(signals.id, id)).run();

      removed.push({
        id: row.id,
        sender: row.sender,
        subject: row.subject,
        disposition: row.disposition,
        actions: actionCount,
        events: eventCount,
        thoughtId: row.thoughtId,
      });
    }
  });
  return removed;
}
