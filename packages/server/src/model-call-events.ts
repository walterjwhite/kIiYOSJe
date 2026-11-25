/**
 * Writes `ai.call.started` and `ai.call.finished` events as model calls happen,
 * so a live view (Model Trace) can show a call while it runs, not only once the
 * whole signal is done. Fields are an allowlist: operation, provider, model,
 * transport, priority, duration, and an error's type and status. Never prompt,
 * response, or error text (observability.md).
 */

import { events, newId, type Db } from "@mind/core";
import { type ModelCallEvent, onModelCall } from "@mind/pipeline";

export function toEventRow(e: ModelCallEvent): {
  id: string;
  actor: string;
  kind: string;
  payload: string;
} {
  const payload = {
    callId: e.callId,
    operation: e.operation,
    provider: e.provider,
    model: e.model,
    transport: e.transport,
    priority: e.priority,
    ...(e.signalId ? { signalId: e.signalId } : {}),
    ...(e.durationMs !== undefined ? { durationMs: e.durationMs } : {}),
    ...(e.ok !== undefined ? { ok: e.ok } : {}),
    ...(e.errorType !== undefined ? { errorType: e.errorType } : {}),
    ...(e.statusCode !== undefined ? { statusCode: e.statusCode } : {}),
  };
  return {
    id: newId(),
    actor: "system",
    kind: e.phase === "started" ? "ai.call.started" : "ai.call.finished",
    payload: JSON.stringify(payload),
  };
}

/** Starts recording; returns a function that stops. `listen` is replaceable for tests. */
export function recordModelCalls(
  db: Db,
  listen: (listener: (e: ModelCallEvent) => void) => () => void = onModelCall,
): () => void {
  return listen((e) => {
    try {
      db.insert(events).values(toEventRow(e)).run();
    } catch {
      /* the audit row is best effort; the call itself must not fail for it */
    }
  });
}
