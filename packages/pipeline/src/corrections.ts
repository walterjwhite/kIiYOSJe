/**
 * Corrections: the times the operator changed what mind did. They are the raw
 * material for a drafted learning (`learning-from-corrections.ts`).
 *
 *   edited     the operator rewrote a draft before sending (the first draft is kept in
 *              `actions.original_body`)
 *   discarded  the operator threw a draft away
 *   moved      the operator moved a signal to another Direction
 *   unfiled    the operator pulled a signal out of the digest, so filing it was wrong
 *
 * Reads rows only. Text is clipped to a few hundred characters, because it goes into
 * one model prompt (`privacy-data.md`).
 */

import type { Db } from "@mind/core";
import { actions, events, signals } from "@mind/core";
import { and, eq, gte, inArray } from "drizzle-orm";

export type CorrectionKind = "edited" | "discarded" | "moved" | "unfiled";

export interface Correction {
  kind: CorrectionKind;
  /** The Direction that handled the signal, or null for the catch-all. */
  directionId: string | null;
  signalId: string;
  at: string;
  subject: string | null;
  /** The start of the message. */
  excerpt: string;
  /** What mind drafted. For `edited` and `discarded`. */
  drafted: string | null;
  /** What the operator wrote instead. For `edited`. */
  final: string | null;
  /** For `moved`: the Direction the operator chose. */
  movedTo: string | null;
}

export const MAX_CORRECTION_CHARS = 300;
const SUBJECT_CHARS = 120;

const clip = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** Retention's marker is never sent to a model (`privacy-data.md` rule 2). */
const redacted = (text: string | null | undefined): boolean =>
  typeof text === "string" && text.startsWith("[redacted");

function bodyOf(payload: string): string | null {
  try {
    const body = (JSON.parse(payload) as { body?: unknown }).body;
    return typeof body === "string" && body.trim() !== "" ? body : null;
  } catch {
    return null;
  }
}

function payloadOf(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Every correction since `since`, newest first. */
export function gatherCorrections(db: Db, since: string): Correction[] {
  const out: Correction[] = [];

  // Drafts the operator edited or discarded.
  const rows = db
    .select({
      signalId: actions.signalId,
      status: actions.status,
      payload: actions.payload,
      originalBody: actions.originalBody,
      createdAt: actions.createdAt,
      directionId: signals.directionId,
      subject: signals.subject,
      body: signals.body,
    })
    .from(actions)
    .innerJoin(signals, eq(signals.id, actions.signalId))
    .where(and(eq(actions.kind, "reply"), gte(actions.createdAt, since)))
    .all();
  for (const r of rows) {
    if (redacted(r.body) || redacted(r.originalBody)) continue;
    const current = bodyOf(r.payload);
    const base = {
      directionId: r.directionId,
      signalId: r.signalId ?? "",
      at: r.createdAt,
      subject: r.subject ? clip(r.subject, SUBJECT_CHARS) : null,
      excerpt: clip(r.body, MAX_CORRECTION_CHARS),
      movedTo: null,
    };
    if (r.status === "discarded") {
      out.push({
        ...base,
        kind: "discarded",
        drafted: clip(r.originalBody ?? current ?? "", MAX_CORRECTION_CHARS) || null,
        final: null,
      });
    } else if (
      r.originalBody !== null &&
      current !== null &&
      r.originalBody.trim() !== current.trim()
    ) {
      out.push({
        ...base,
        kind: "edited",
        drafted: clip(r.originalBody, MAX_CORRECTION_CHARS),
        final: clip(current, MAX_CORRECTION_CHARS),
      });
    }
  }

  // Signals the operator moved, or pulled out of the digest.
  const moves = db
    .select({ at: events.at, kind: events.kind, payload: events.payload })
    .from(events)
    .where(
      and(inArray(events.kind, ["signal.reclassified", "signal.unfiled"]), gte(events.at, since)),
    )
    .all();
  const ids = new Set<string>();
  for (const m of moves) {
    const id = payloadOf(m.payload)["signalId"];
    if (typeof id === "string") ids.add(id);
  }
  const found =
    ids.size === 0
      ? []
      : db
          .select({
            id: signals.id,
            directionId: signals.directionId,
            subject: signals.subject,
            body: signals.body,
          })
          .from(signals)
          .where(inArray(signals.id, [...ids]))
          .all();
  const bySignal = new Map(found.map((s) => [s.id, s]));
  for (const m of moves) {
    const p = payloadOf(m.payload);
    const signal = typeof p["signalId"] === "string" ? bySignal.get(p["signalId"]) : undefined;
    if (!signal || redacted(signal.body)) continue;
    const moved = m.kind === "signal.reclassified";
    const from = typeof p["fromDirectionId"] === "string" ? p["fromDirectionId"] : null;
    const to = typeof p["toDirectionId"] === "string" ? p["toDirectionId"] : null;
    out.push({
      kind: moved ? "moved" : "unfiled",
      directionId: moved ? from : signal.directionId,
      signalId: signal.id,
      at: m.at,
      subject: signal.subject ? clip(signal.subject, SUBJECT_CHARS) : null,
      excerpt: clip(signal.body, MAX_CORRECTION_CHARS),
      drafted: null,
      final: null,
      movedTo: moved ? to : null,
    });
  }

  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/** Corrections grouped by the Direction they concern (null is the catch-all), largest group first. */
export function groupByDirection(
  corrections: readonly Correction[],
): Map<string | null, Correction[]> {
  const groups = new Map<string | null, Correction[]>();
  for (const c of corrections) {
    const list = groups.get(c.directionId) ?? [];
    list.push(c);
    groups.set(c.directionId, list);
  }
  return new Map([...groups.entries()].sort((a, b) => b[1].length - a[1].length));
}
