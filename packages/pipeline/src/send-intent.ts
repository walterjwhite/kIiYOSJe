/**
 * Sends are claimed, recorded, then made (`security.md` rule 3).
 *
 * Every path that calls an adapter's `send` first claims the action: one atomic update from
 * `proposed` to `sending`, plus an `action.send_intent` event in the same transaction. Only
 * the caller whose update changed a row may send, so a double click, a retried request, or an
 * autonomous send racing a human approval cannot send the same draft twice in this process.
 *
 * If the process dies between the claim and the answer, the row stays `sending`. At the next
 * start `recoverInterruptedSends` marks it `failed` and records `action.send_interrupted`.
 * It is never retried by itself, because the provider may already have delivered it: the
 * operator checks the Sent folder first. `failed` has no send path, so nothing resends it.
 *
 * The idempotency key (`mind-send-<action id>`) names the attempt in the audit trail. The
 * providers mind talks to take no idempotency key, so the key is not enforced by them. The
 * claim above is what prevents a duplicate.
 */

import type { Db } from "@mind/core";
import { actions, events, newId } from "@mind/core";
import { and, eq } from "drizzle-orm";

export function sendIdempotencyKey(actionId: string): string {
  return `mind-send-${actionId}`;
}

export interface SendClaim {
  readonly key: string;
}

/**
 * Takes the right to send this action. Returns null when it is not `proposed` (already
 * claimed, sent, discarded, or failed): the caller must then not send.
 */
export function claimSend(
  db: Db,
  actionId: string,
  actor: "user" | "system",
  detail: Record<string, unknown> = {},
): SendClaim | null {
  const key = sendIdempotencyKey(actionId);
  return db.transaction((tx) => {
    const claimed = tx
      .update(actions)
      .set({ status: "sending" })
      .where(and(eq(actions.id, actionId), eq(actions.status, "proposed")))
      .run();
    if (claimed.changes !== 1) return null;
    tx.insert(events)
      .values({
        id: newId(),
        actor,
        kind: "action.send_intent",
        payload: JSON.stringify({ actionId, idempotencyKey: key, ...detail }),
      })
      .run();
    return { key };
  });
}

/** The provider accepted it. */
export function markSent(db: Db, actionId: string, sentAt: string): void {
  db.update(actions)
    .set({ status: "sent", sentAt })
    .where(and(eq(actions.id, actionId), eq(actions.status, "sending")))
    .run();
}

/** The provider refused or the call threw. Terminal: the operator decides what to do next. */
export function markSendFailed(db: Db, actionId: string): void {
  db.update(actions)
    .set({ status: "failed" })
    .where(and(eq(actions.id, actionId), eq(actions.status, "sending")))
    .run();
}

/** Gives the action back to the Queue after a failed send that the operator can safely retry. */
export function releaseSend(db: Db, actionId: string): void {
  db.update(actions)
    .set({ status: "proposed" })
    .where(and(eq(actions.id, actionId), eq(actions.status, "sending")))
    .run();
}

/**
 * Run once at startup, before any adapter starts. Returns how many sends were interrupted.
 * Each becomes `failed` with an event that says to check the provider before sending again.
 */
export function recoverInterruptedSends(db: Db): number {
  const stuck = db
    .select({ id: actions.id })
    .from(actions)
    .where(eq(actions.status, "sending"))
    .all();
  for (const { id } of stuck) {
    db.transaction((tx) => {
      tx.update(actions).set({ status: "failed" }).where(eq(actions.id, id)).run();
      tx.insert(events)
        .values({
          id: newId(),
          actor: "system",
          kind: "action.send_interrupted",
          payload: JSON.stringify({
            actionId: id,
            idempotencyKey: sendIdempotencyKey(id),
            note: "mind stopped while sending this. It may or may not have been delivered: check the provider's Sent folder before writing it again.",
          }),
        })
        .run();
    });
  }
  return stuck.length;
}
