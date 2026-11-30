/**
 * Sender fatigue: senders the operator keeps pulling out of the digest.
 *
 * Every `signal.unfiled` event is a correction — filing that sender's mail was
 * wrong. When one sender crosses the threshold inside the window, the digest
 * gets an advisory suggestion ("you have pulled N messages from X; unsubscribe?")
 * with the unsubscribe link when the pulled message carried one.
 *
 * Advisory only: nothing is sent, no link is opened, and the operator dismisses
 * a suggestion through the ordinary `digest.dismissed` event. Senders whose
 * pulled mail matches a muted digest interest do not count — the operator
 * already told the digest to push that content down.
 *
 * See `.kiro/specs/focus-and-triage` and issue #57.
 */

import type { Db, DigestPreferences } from "@mind/core";
import { events, signals } from "@mind/core";
import { and, eq, gte, inArray } from "drizzle-orm";
import { containsStems, stemWords } from "./text-match.js";

/** Pulls inside this many days count toward a suggestion. */
export const FATIGUE_WINDOW_DAYS = 30;
/** Unfiles needed before a sender is suggested. */
export const FATIGUE_THRESHOLD = 3;

export interface SenderSuggestion {
  /** Stable id for dismiss: `unsubscribe:<sender>`. */
  id: string;
  /** Normalized sender address (lowercase, display name stripped). */
  sender: string;
  /** Unfiles counted inside the window. */
  count: number;
  /** When the most recent counted pull happened. */
  lastAt: string;
  /** First unsubscribe-looking URL in the most recent pulled body, or null. */
  unsubscribeUrl: string | null;
}

const DAY_MS = 86_400_000;
const SEARCH_CHARS = 2_000;
const URL_CHARS = 500;

/** `Name <addr>` → `addr`; anything else lowercased and trimmed. */
function normalizeSender(raw: string): string {
  const bracketed = /<([^<>\s]+@[^<>\s]+)>/.exec(raw);
  const addr = bracketed?.[1] ?? raw.trim();
  return addr.toLowerCase();
}

/** First http(s) URL on text mentioning unsubscribe, or null. */
export function findUnsubscribeUrl(body: string): string | null {
  for (const m of body.matchAll(/https?:\/\/[^\s"'<>()[\]]+/gi)) {
    // Trailing sentence punctuation is not part of the URL. Trimmed by hand:
    // a regex like /[.,;:!?)\]]+$/ is polynomial-backtracking on "!!!!...".
    let url = m[0];
    while (url.length > 0 && ".,;:!?)]".includes(url.charAt(url.length - 1))) {
      url = url.slice(0, -1);
    }
    const lineStart = body.lastIndexOf("\n", m.index) + 1;
    const context = body.slice(lineStart, m.index + url.length);
    if (/unsub/i.test(context) && url.length <= URL_CHARS) return url;
  }
  return null;
}

interface UnfiledRow {
  signalId: string;
  at: string;
  sender: string;
  subject: string | null;
  body: string;
}

function dismissedSenders(db: Db): Set<string> {
  const out = new Set<string>();
  for (const e of db
    .select({ payload: events.payload })
    .from(events)
    .where(eq(events.kind, "digest.dismissed"))
    .all()) {
    try {
      const itemId = (JSON.parse(e.payload) as { itemId?: unknown }).itemId;
      if (typeof itemId === "string" && itemId.startsWith("unsubscribe:")) {
        out.add(itemId.slice("unsubscribe:".length));
      }
    } catch {
      // A malformed payload dismisses nothing.
    }
  }
  return out;
}

/**
 * Senders with at least `FATIGUE_THRESHOLD` unfiles inside the window, muted
 * pulls excluded, minus senders already dismissed. Newest pull first.
 */
export function senderFatigue(
  db: Db,
  prefs: DigestPreferences,
  now: Date = new Date(),
): SenderSuggestion[] {
  const since = new Date(now.getTime() - FATIGUE_WINDOW_DAYS * DAY_MS).toISOString();
  const rows = db
    .select({ at: events.at, payload: events.payload })
    .from(events)
    .where(and(eq(events.kind, "signal.unfiled"), gte(events.at, since)))
    .all();
  if (rows.length === 0) return [];

  const ids = new Set<string>();
  for (const r of rows) {
    try {
      const id = (JSON.parse(r.payload) as { signalId?: unknown }).signalId;
      if (typeof id === "string") ids.add(id);
    } catch {
      // skip malformed payloads
    }
  }
  if (ids.size === 0) return [];

  const found = db
    .select({
      id: signals.id,
      sender: signals.sender,
      subject: signals.subject,
      body: signals.body,
    })
    .from(signals)
    .where(inArray(signals.id, [...ids]))
    .all();
  const byId = new Map(found.map((s) => [s.id, s]));

  const muted = prefs.mute.map((p) => stemWords(p));
  const groups = new Map<string, { count: number; lastAt: string; newest: UnfiledRow | null }>();
  for (const r of rows) {
    let signalId: string;
    try {
      const parsed = JSON.parse(r.payload) as { signalId?: unknown };
      if (typeof parsed.signalId !== "string") continue;
      signalId = parsed.signalId;
    } catch {
      continue;
    }
    const s = byId.get(signalId);
    if (!s) continue;
    const stems = stemWords(`${s.subject ?? ""}\n${s.body.slice(0, SEARCH_CHARS)}`);
    if (muted.some((m) => containsStems(stems, m))) continue;

    const sender = normalizeSender(s.sender);
    if (sender === "") continue;
    const group = groups.get(sender) ?? { count: 0, lastAt: "", newest: null };
    group.count += 1;
    if (r.at > group.lastAt) {
      group.lastAt = r.at;
      group.newest = {
        signalId,
        at: r.at,
        sender,
        subject: s.subject,
        body: s.body,
      };
    }
    groups.set(sender, group);
  }

  const dismissed = dismissedSenders(db);
  return [...groups.entries()]
    .filter(([sender, g]) => g.count >= FATIGUE_THRESHOLD && !dismissed.has(sender))
    .map(([sender, g]) => ({
      id: `unsubscribe:${sender}`,
      sender,
      count: g.count,
      lastAt: g.lastAt,
      unsubscribeUrl: g.newest ? findUnsubscribeUrl(g.newest.body) : null,
    }))
    .sort((a, b) => b.count - a.count || b.lastAt.localeCompare(a.lastAt));
}
