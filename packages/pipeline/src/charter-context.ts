/**
 * Charter answers as prompt text for a message that belongs to a goal.
 *
 * A charter lives on one goal Thought. A message only learns which goal it
 * belongs to after it has been linked — the first message of a thread is
 * classified and drafted before autolink runs — so this module answers a
 * narrower question than "the goal of this message": "the goal this thread is
 * already linked to". A new thread simply has no charter text yet. That is the
 * honest limit, and it is why the text is a preference rather than a rule.
 *
 * The returned block is the same one `charterForPrompt` produces for the
 * charter's own call: delimited, closing delimiter stripped, and charged
 * against the same budget. Redacted answers are markers left by retention, not
 * answers, and are never sent.
 */

import { charters, type Db, signals, thoughts } from "@mind/core";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { type CharterTurnLike, charterForPrompt } from "./charter.js";

/** `[redacted after 7d]` — retention replaced the text, so there is nothing to say. */
const REDACTED = /^\[redacted after \d+d\]$/;

function parseTurns(json: string): CharterTurnLike[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const turns: CharterTurnLike[] = [];
  for (const value of parsed) {
    if (typeof value !== "object" || value === null) continue;
    const turn = value as { author?: unknown; text?: unknown };
    if (turn.author !== "operator" && turn.author !== "model") continue;
    if (typeof turn.text !== "string") continue;
    turns.push({ author: turn.author, kind: "note", text: turn.text });
  }
  return turns;
}

/** The answers a prompt may carry; questions and redaction markers are dropped. */
function answerText(turns: readonly CharterTurnLike[]): string {
  return charterForPrompt(
    turns.filter((t) => t.author === "operator" && !REDACTED.test(t.text.trim())),
  ).text;
}

/** The newest charter for one goal, or "" when it has no answers worth sending. */
export function charterTextForGoal(db: Db, goalId: string | null): string {
  if (!goalId) return "";
  const row = db
    .select()
    .from(charters)
    .where(eq(charters.thoughtId, goalId))
    .orderBy(desc(charters.updatedAt))
    .limit(1)
    .get();
  return row ? answerText(parseTurns(row.turns)) : "";
}

/**
 * The newest charter with answers among the goals this thread is already linked
 * to. One goal is the normal case; a thread linked to two goals is ambiguous, so
 * the most recently edited charter wins rather than two blocks competing inside
 * one prompt.
 */
export function charterTextForThread(db: Db, threadId: string | null): string {
  if (!threadId) return "";

  const linked = db
    .selectDistinct({ thoughtId: signals.thoughtId })
    .from(signals)
    .where(and(eq(signals.threadId, threadId), isNotNull(signals.thoughtId)))
    .all()
    .map((row) => row.thoughtId)
    .filter((id): id is string => id !== null);
  if (linked.length === 0) return "";

  const goals = db
    .select({ id: thoughts.id })
    .from(thoughts)
    .where(and(inArray(thoughts.id, linked), eq(thoughts.state, "goal")))
    .all();
  if (goals.length === 0) return "";

  const goalIds = goals.map((g) => g.id);
  const rows = db
    .select()
    .from(charters)
    .where(inArray(charters.thoughtId, goalIds))
    .orderBy(desc(charters.updatedAt))
    .all();

  for (const row of rows) {
    const text = answerText(parseTurns(row.turns));
    if (text !== "") return text;
  }
  return "";
}
