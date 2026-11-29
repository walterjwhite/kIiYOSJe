/**
 * The small pieces of ingest() that other modules also need: reply tracking,
 * send-time guard checks, commitment lookup, and the draft's model id. They
 * live apart from ingest.ts so the phase modules can use them without a
 * circular import.
 */

import type { Commitment, Db, NewSignal } from "@mind/core";
import {
  isOpenCommitment,
  operatorAddresses,
  parseCommitment,
  signals,
  thoughts,
} from "@mind/core";
import { and, desc, eq, gte, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { ModelTrace } from "./model.js";

/** The model that wrote the draft, from the model calls made for this signal. Null if none did. */
export function draftModelId(calls: readonly ModelTrace[]): string | null {
  for (let i = calls.length - 1; i >= 0; i--) {
    const call = calls[i];
    if (call?.operation === "draft" && call.ok) return call.model;
  }
  return null;
}

/**
 * The newest open commitment in this thread, if any. Reads from the Thought,
 * but uses the Signal rows to establish thread membership, so a thread that
 * spans several Thoughts still resolves chronologically.
 */
export function findOpenCommitmentInThread(
  db: Db,
  threadId: string,
): { thoughtId: string; commitment: Commitment } | null {
  const rows = db
    .select({
      thoughtId: thoughts.id,
      commitment: thoughts.commitment,
      receivedAt: signals.receivedAt,
    })
    .from(signals)
    .innerJoin(thoughts, eq(thoughts.id, signals.thoughtId))
    .where(and(eq(signals.threadId, threadId), isNotNull(thoughts.commitment)))
    .orderBy(desc(signals.receivedAt))
    .limit(20)
    .all();

  for (const row of rows) {
    if (!row.thoughtId) continue;
    const commitment = parseCommitment(row.commitment);
    if (commitment && isOpenCommitment(commitment)) {
      return { thoughtId: row.thoughtId, commitment };
    }
  }
  return null;
}

/**
 * An inbound message from someone other than the operator closes every
 * outstanding wait in that thread. Returns the thread id when it did.
 */
export function markReplyReceived(db: Db, signal: NewSignal, at: string): string | null {
  if (!signal.threadId) return null;
  const self = new Set(operatorAddresses().map((a) => a.toLowerCase()));
  if (self.has(signal.sender.toLowerCase())) return null;

  const pending = db
    .select({ id: signals.id })
    .from(signals)
    .where(
      and(
        eq(signals.threadId, signal.threadId),
        isNotNull(signals.awaitingReplyAt),
        isNull(signals.replyReceivedAt),
      ),
    )
    .all();
  if (pending.length === 0) return null;

  db.update(signals)
    .set({ replyReceivedAt: at })
    .where(
      and(
        eq(signals.threadId, signal.threadId),
        isNotNull(signals.awaitingReplyAt),
        isNull(signals.replyReceivedAt),
      ),
    )
    .run();

  db.update(thoughts)
    .set({ awaitingReplyAt: null })
    .where(
      and(
        isNotNull(thoughts.awaitingReplyAt),
        sql`${thoughts.id} in (select thought_id from signals where thread_id = ${signal.threadId} and thought_id is not null)`,
      ),
    )
    .run();

  return signal.threadId;
}

/** Called after an outbound reply (autonomous or approved) actually goes out. */
export function markThreadAwaitingReply(
  db: Db,
  threadId: string | null,
  at: string,
  thoughtId?: string | null,
): void {
  if (threadId) {
    db.update(signals).set({ awaitingReplyAt: at }).where(eq(signals.threadId, threadId)).run();
  }
  if (thoughtId) {
    db.update(thoughts).set({ awaitingReplyAt: at }).where(eq(thoughts.id, thoughtId)).run();
  }
}

export function evaluateGuards(
  // Only the guards matter here, so a drafted config can be checked before it
  // exists as a row (draft preview for goal charters).
  dir: { guards: string | null },
  signal: NewSignal,
  db: Db,
): { triggered: boolean } {
  if (!dir.guards) return { triggered: false };

  let guards: { maxPerThreadPerHour?: number; escalateOn?: string[] };
  try {
    guards = JSON.parse(dir.guards);
  } catch {
    return { triggered: false };
  }

  if (guards.escalateOn && guards.escalateOn.length > 0) {
    const bodyLower = signal.body.toLowerCase();
    for (const topic of guards.escalateOn) {
      if (bodyLower.includes(topic.toLowerCase())) {
        return { triggered: true };
      }
    }
  }

  if (guards.maxPerThreadPerHour != null && signal.threadId != null) {
    const oneHourAgo = new Date(signal.receivedAt.getTime() - 60 * 60 * 1000).toISOString();
    const result = db
      .select({ count: sql<number>`count(*)` })
      .from(signals)
      .where(
        and(
          eq(signals.threadId, signal.threadId),
          or(eq(signals.disposition, "absorbed"), eq(signals.disposition, "new")),
          gte(signals.receivedAt, oneHourAgo),
        ),
      )
      .get();

    const count = result?.count ?? 0;
    if (count >= guards.maxPerThreadPerHour) {
      return { triggered: true };
    }
  }

  return { triggered: false };
}
