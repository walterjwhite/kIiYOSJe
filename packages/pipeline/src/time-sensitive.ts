/**
 * Time-sensitive items for the digest: things that are not waiting for a decision in the
 * Queue but that you would want to see before they pass.
 *
 *   meeting       a calendar event whose preparation time has come and that has not ended
 *   conversation  a goal's conversation that ended because nobody replied in time
 *   thought       a Thought whose deadline has passed or is close
 *   send          a reply mind could not send, or stopped while sending: it may or may not have
 *                 gone out, and nothing else would show it
 *
 * Pure: it takes rows and returns items, ordered most pressing first. Pulled, never
 * pushed (`product.md`). Spec: .kiro/specs/focus-and-triage (requirement 5, meetings).
 */

import type { CalendarSnapshot, MeetingSettings } from "@mind/core";

export type TimeSensitiveKind = "meeting" | "conversation" | "thought" | "send";
/** overdue: past its time. now: in progress or due within hours. soon: preparation is due. */
export type TimeSensitiveLevel = "overdue" | "now" | "soon";

export interface TimeSensitiveItem {
  /** Stable, so dismissing it sticks: `meeting:<signal id>`, `conversation:<id>`, `thought:<id>`. */
  readonly id: string;
  readonly kind: TimeSensitiveKind;
  readonly level: TimeSensitiveLevel;
  readonly title: string;
  /** For the Digest: may say how long ago or how soon, so it changes as time passes. */
  readonly detail: string;
  /** For the spoken summary: absolute times only, so the same items give the same words. */
  readonly spoken: string;
  /** What orders the item: the meeting's start, or when the deadline or expiry fell. ISO-8601. */
  readonly at: string;
  readonly signalId: string | null;
  readonly thoughtId: string | null;
  /** The goal the item is about, when it has one. The Digest shows it beside the card. */
  readonly goalTitle: string | null;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LEVEL_RANK: Record<TimeSensitiveLevel, number> = { overdue: 0, now: 1, soon: 2 };

/** A Thought due within this long is shown as due now. */
export const THOUGHT_NOW_WINDOW_MS = 4 * HOUR;
/** A meeting with no end time is taken to last this long. */
const DEFAULT_MEETING_MS = HOUR;

export function sortTimeSensitive(items: readonly TimeSensitiveItem[]): TimeSensitiveItem[] {
  return [...items].sort(
    (a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || a.at.localeCompare(b.at),
  );
}

const when = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function span(ms: number): string {
  const abs = Math.abs(ms);
  if (abs < HOUR) return `${Math.max(1, Math.round(abs / MINUTE))} min`;
  if (abs < 24 * HOUR) return `${Math.round(abs / HOUR)} h`;
  return `${Math.round(abs / (24 * HOUR))} d`;
}

// ── meetings ───────────────────────────────────────────────────────────────

/** Start and end of a calendar signal, read from the `Starts:` and `Ends:` lines the calendar adapter writes. */
export function eventTimes(body: string): { start: Date; end: Date | null } | null {
  const read = (label: string): Date | null => {
    const m = new RegExp(`^${label}:\\s*(\\S+)\\s*$`, "m").exec(body);
    if (!m) return null;
    const d = new Date(m[1] ?? "");
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const start = read("Starts");
  return start ? { start, end: read("Ends") } : null;
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** The local time `minutes` after midnight on the day of `day`. */
function atMinutes(day: Date, minutes: number): Date {
  const d = new Date(day);
  d.setHours(0, 0, 0, 0);
  d.setMinutes(minutes);
  return d;
}

/**
 * When preparation for a meeting is due. A meeting that starts before your day begins, or within
 * `earlyMinutes` after it, is prepared when the previous working day ends (Saturday and Sunday
 * are skipped). Any other meeting is prepared when your day begins.
 */
export function prepDueAt(start: Date, settings: MeetingSettings): Date {
  const dayStart = atMinutes(start, minutesOf(settings.startTime));
  if (start.getTime() >= dayStart.getTime() + settings.earlyMinutes * MINUTE) return dayStart;

  const previous = new Date(start);
  previous.setDate(previous.getDate() - 1);
  while (previous.getDay() === 0 || previous.getDay() === 6)
    previous.setDate(previous.getDate() - 1);
  return atMinutes(previous, minutesOf(settings.endTime));
}

export interface MeetingSignal {
  readonly id: string;
  readonly subject: string | null;
  readonly body: string;
  /** The calendar adapter's key for the event: account, calendar, event id, and start. */
  readonly externalId?: string | null;
  /** `<account>:<calendarId>`: the calendar the event came from. */
  readonly threadId?: string | null;
}

/**
 * False when the calendar's last poll shows the event is gone: its calendar answered in full,
 * the event's start was inside the poll's window, and the event's key was not among those
 * returned. A moved event gets a new key (its start is part of it), so the old one is gone too.
 * In every other case (no poll yet, its calendar failed, outside the window) it is kept.
 */
export function stillOnCalendar(
  event: MeetingSignal,
  start: Date,
  snapshot: CalendarSnapshot | null | undefined,
): boolean {
  if (!snapshot || !event.externalId || !event.threadId) return true;
  if (!snapshot.sources.includes(event.threadId)) return true;
  const t = start.getTime();
  if (t < Date.parse(snapshot.from) || t > Date.parse(snapshot.to)) return true;
  return snapshot.eventKeys.includes(event.externalId);
}

/** Meetings whose preparation time has come and that have not ended. */
export function meetingItems(
  events: readonly MeetingSignal[],
  now: Date,
  settings: MeetingSettings,
  calendar: CalendarSnapshot | null = null,
): TimeSensitiveItem[] {
  if (!settings.enabled) return [];
  const items: TimeSensitiveItem[] = [];
  // The same meeting on two calendars, or two accounts, is one item.
  const seen = new Set<string>();
  for (const event of events) {
    const times = eventTimes(event.body);
    if (!times) continue;
    const { start } = times;
    if (!stillOnCalendar(event, start, calendar)) continue;
    const key = `${start.toISOString()}|${(event.subject ?? "").trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const end = times.end ?? new Date(start.getTime() + DEFAULT_MEETING_MS);
    if (now.getTime() >= end.getTime()) continue;

    const due = prepDueAt(start, settings);
    if (now.getTime() < due.getTime()) continue;

    const untilStart = start.getTime() - now.getTime();
    const inProgress = untilStart <= 0;
    const imminent = untilStart <= settings.imminentMinutes * MINUTE;
    const detail = inProgress
      ? `In progress since ${when.format(start)}.`
      : imminent
        ? `Starts in ${span(untilStart)} (${when.format(start)}).`
        : `Starts ${when.format(start)}. Preparation was due ${when.format(due)}.`;
    items.push({
      id: `meeting:${event.id}`,
      kind: "meeting",
      level: inProgress || imminent ? "now" : "soon",
      title: event.subject?.trim() || "Meeting",
      detail,
      spoken: `Starts ${when.format(start)}.`,
      at: start.toISOString(),
      signalId: event.id,
      thoughtId: null,
      goalTitle: null,
    });
  }
  return items;
}

// ── conversations that nobody answered ─────────────────────────────────────

export interface ExpiredConversation {
  readonly id: string;
  readonly thoughtId: string;
  readonly goalTitle: string;
  readonly counterpart: string;
  /** When the last message went out. */
  readonly lastMessageAt: string | null;
  /** When the conversation ended as expired. */
  readonly expiredAt: string;
}

export function expiredConversationItems(
  rows: readonly ExpiredConversation[],
  now: Date,
): TimeSensitiveItem[] {
  return rows.map((c) => {
    const since = c.lastMessageAt ? now.getTime() - Date.parse(c.lastMessageAt) : NaN;
    const waited = Number.isNaN(since)
      ? ""
      : ` It has been ${span(since)} since your last message.`;
    return {
      id: `conversation:${c.id}`,
      kind: "conversation",
      level: "soon",
      title: `No reply from ${c.counterpart}`,
      detail: `The conversation for "${c.goalTitle}" ended without an answer.${waited} Chase them, or leave it.`,
      spoken: `The conversation for "${c.goalTitle}" ended without an answer.`,
      at: c.expiredAt,
      signalId: null,
      thoughtId: c.thoughtId,
      goalTitle: c.goalTitle,
    };
  });
}

// ── thoughts past or near their deadline ───────────────────────────────────

export interface DueThought {
  readonly id: string;
  readonly title: string;
  readonly escalateBy: string;
}

export function dueThoughtItems(rows: readonly DueThought[], now: Date): TimeSensitiveItem[] {
  const items: TimeSensitiveItem[] = [];
  for (const t of rows) {
    const due = Date.parse(t.escalateBy);
    if (Number.isNaN(due)) continue;
    const left = due - now.getTime();
    if (left > THOUGHT_NOW_WINDOW_MS) continue;
    items.push({
      id: `thought:${t.id}`,
      kind: "thought",
      level: left <= 0 ? "overdue" : "now",
      title: t.title,
      detail: left <= 0 ? `Deadline passed ${span(left)} ago.` : `Due in ${span(left)}.`,
      spoken: left <= 0 ? `The deadline was ${when.format(due)}.` : `Due ${when.format(due)}.`,
      at: new Date(due).toISOString(),
      signalId: null,
      thoughtId: t.id,
      goalTitle: t.title,
    });
  }
  return items;
}

// ── replies that failed to send ────────────────────────────────────────────

export interface FailedSend {
  readonly actionId: string;
  readonly signalId: string | null;
  readonly subject: string | null;
  /** When the action was made. */
  readonly at: string;
}

export function failedSendItems(rows: readonly FailedSend[]): TimeSensitiveItem[] {
  return rows.map((r) => ({
    id: `send:${r.actionId}`,
    kind: "send",
    level: "now",
    title: r.subject?.trim() ? `Reply to: ${r.subject.trim()}` : "A reply",
    detail:
      "mind could not send this reply, or stopped while sending it. It may have gone out: check your Sent folder, then reply yourself if it did not.",
    spoken: "A reply could not be sent. Check your Sent folder.",
    at: r.at,
    signalId: r.signalId,
    thoughtId: null,
    goalTitle: null,
  }));
}
