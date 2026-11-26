/**
 * The send gates, evaluated in one place and recorded (`safety-send-gating` requirements 2 and 8).
 *
 * An automatic send needs every gate open:
 *   adapterCanSend  the adapter can send, now
 *   autonomySend    the Direction is enabled and set to `autonomy: send`, read again from the
 *                   database at send time, so a change made while the draft was written counts
 *   sendEnabled     the Sending switch (or MIND_SEND_ENABLED, which wins when set)
 *   notPaused       no pause flag
 *   nonEmpty        the draft has text
 *
 * A human approval in the Queue is the authorization for its own send, so it needs only the gates
 * that are not about autonomy: adapterCanSend, notPaused, nonEmpty (`product.md`, Safety posture).
 *
 * The result names every gate and which ones blocked, and is stored on the send's events, so a
 * send or a refusal can be reconstructed from the events alone. It holds booleans and ids only.
 */

import type { Db } from "@mind/core";
import { directions, events, isPaused, newId, sendSwitchOn } from "@mind/core";
import { eq } from "drizzle-orm";

export type GateName = "adapterCanSend" | "autonomySend" | "sendEnabled" | "notPaused" | "nonEmpty";

export interface GateResult {
  readonly allowed: boolean;
  /** Each gate that was evaluated, open (true) or closed (false). */
  readonly gates: Readonly<Partial<Record<GateName, boolean>>>;
  /** The closed gates, in the order above. Empty when allowed. */
  readonly blockedBy: readonly GateName[];
}

const ORDER: readonly GateName[] = [
  "adapterCanSend",
  "autonomySend",
  "sendEnabled",
  "notPaused",
  "nonEmpty",
];

function result(gates: Partial<Record<GateName, boolean>>): GateResult {
  const blockedBy = ORDER.filter((g) => gates[g] === false);
  return { allowed: blockedBy.length === 0, gates, blockedBy };
}

export interface AutoSendInput {
  readonly db: Db;
  readonly directionId: string | null;
  readonly adapterCanSend: boolean;
  readonly body: string;
}

/** All five gates, read now. Use immediately before claiming an automatic send. */
export function autoSendGates(input: AutoSendInput): GateResult {
  const direction = input.directionId
    ? input.db
        .select({ autonomy: directions.autonomy, enabled: directions.enabled })
        .from(directions)
        .where(eq(directions.id, input.directionId))
        .get()
    : undefined;
  return result({
    adapterCanSend: input.adapterCanSend,
    autonomySend: direction?.autonomy === "send" && direction.enabled === true,
    sendEnabled: sendSwitchOn(),
    notPaused: !isPaused(),
    nonEmpty: input.body.trim() !== "",
  });
}

/** The gates a human approval still has to pass. */
export function approvalGates(input: { adapterCanSend: boolean; body: string }): GateResult {
  return result({
    adapterCanSend: input.adapterCanSend,
    notPaused: !isPaused(),
    nonEmpty: input.body.trim() !== "",
  });
}

/** Records that an automatic send was stopped, and by which gates. No message content. */
export function recordSendBlocked(
  db: Db,
  actionId: string,
  gates: GateResult,
  detail: Record<string, unknown> = {},
): void {
  db.insert(events)
    .values({
      id: newId(),
      actor: "system",
      kind: "action.send_blocked",
      payload: JSON.stringify({
        actionId,
        ...detail,
        gates: gates.gates,
        blockedBy: gates.blockedBy,
      }),
    })
    .run();
}
