/**
 * "Seen, nothing more to do", in one step: marks the signal reviewed, closes its
 * linked thought, and dismisses any proposed reply. Dismissed (not discarded),
 * so acknowledging does not count as rejecting the draft in the Direction's
 * override rate. Used by `POST /signals/:id/acknowledge` (the operator) and by
 * the pull request resolution rule (the system). One `signal.acknowledged` event.
 */

import { actions, events, newId, signals, thoughts, type Db } from "@mind/core";
import { and, eq } from "drizzle-orm";

export interface Acknowledged {
  reviewedAt: string;
  closedThoughtId: string | null;
  dismissedActionIds: string[];
}

export function acknowledgeSignal(
  db: Db,
  id: string,
  actor: "user" | "system",
  extra: Record<string, unknown> = {},
): Acknowledged | null {
  const signal = db.select().from(signals).where(eq(signals.id, id)).get();
  if (!signal) return null;

  const at = new Date().toISOString();
  const dismissed = db
    .select({ id: actions.id })
    .from(actions)
    .where(and(eq(actions.signalId, id), eq(actions.status, "proposed")))
    .all()
    .map((a) => a.id);

  let closedThoughtId: string | null = null;
  db.transaction((tx) => {
    tx.update(signals).set({ reviewedAt: at }).where(eq(signals.id, id)).run();

    if (signal.thoughtId) {
      const thought = tx.select().from(thoughts).where(eq(thoughts.id, signal.thoughtId)).get();
      if (thought && thought.state !== "closed") {
        tx.update(thoughts)
          .set({ state: "closed", updatedAt: at })
          .where(eq(thoughts.id, thought.id))
          .run();
        closedThoughtId = thought.id;
      }
    }

    for (const actionId of dismissed) {
      tx.update(actions).set({ status: "dismissed" }).where(eq(actions.id, actionId)).run();
    }

    tx.insert(events)
      .values({
        id: newId(),
        actor,
        kind: "signal.acknowledged",
        payload: JSON.stringify({
          signalId: id,
          closedThoughtId,
          dismissedActionIds: dismissed,
          ...extra,
        }),
      })
      .run();
  });

  return { reviewedAt: at, closedThoughtId, dismissedActionIds: dismissed };
}
