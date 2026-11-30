/**
 * The Calendar screen's read model: upcoming calendar events assembled from
 * the ledger's `kind='event'` signals — never from the network. The calendar
 * adapter's poll already persists events as signals; this merges the copies
 * the same meeting leaves on several calendars, drops the ones the last poll
 * shows moved or cancelled, and attaches the exact-match prep context.
 *
 * Pure: rows in, agenda out. Spec: .kiro/specs/calendar-view.
 */

import type { CalendarSnapshot, MeetingSettings } from "@mind/core";
import { eventTimes, prepDueAt, stillOnCalendar } from "./time-sensitive.js";

const DAY_MS = 86_400_000;
/** A meeting with no end time is taken to last this long (same as time-sensitive). */
const DEFAULT_MEETING_MS = 3_600_000;
/** Prep candidates are signals received this long before now. */
const PREP_LOOKBACK_DAYS = 30;
/** Dispositions that still need the operator's attention. */
const PREP_DISPOSITIONS = new Set(["new", "escalated"]);

/** One `kind='event'` signal row, as the route selects it. */
export interface CalendarEventRow {
  readonly id: string;
  readonly subject: string | null;
  readonly body: string;
  /** The event's organizer, or its calendar id when the source has none. */
  readonly sender: string;
  /** JSON string[] of attendee addresses. */
  readonly recipients: string | null;
  readonly externalId: string | null;
  /** `<account>:<calendarId>` — a source of the event. */
  readonly threadId: string | null;
}

/** A non-event signal that could be prep for a meeting. */
export interface PrepSignalRow {
  readonly id: string;
  readonly sender: string;
  readonly receivedAt: string;
  readonly disposition: string;
}

export interface AgendaPrepSignal {
  readonly id: string;
  readonly sender: string;
  readonly receivedAt: string;
}

export interface AgendaEvent {
  /** The representative signal's id — what `mind.signal.open` opens. */
  readonly id: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly title: string;
  readonly location: string | null;
  readonly organizer: string | null;
  readonly attendees: string[];
  /** Distinct `<account>:<calendarId>` sources the meeting was seen on. */
  readonly sources: string[];
  /** The meeting's prep window is open and it has not ended. */
  readonly needsPrep: boolean;
  readonly prep: { readonly signals: readonly AgendaPrepSignal[] };
}

function parseAttendees(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((a): a is string => typeof a === "string") : [];
  } catch {
    return [];
  }
}

function eventLocation(body: string): string | null {
  const m = /^Location:(.*)$/m.exec(body);
  const loc = m?.[1]?.trim();
  return loc ? loc : null;
}

/**
 * Events whose parsed start falls inside `window`, merged by the same
 * `start|title` key `meetingItems` uses, minus those `stillOnCalendar` rejects,
 * sorted by start. Prep is exact sender equality with the organizer or an
 * attendee — never name or title matching.
 */
export function calendarAgenda(
  events: readonly CalendarEventRow[],
  candidates: readonly PrepSignalRow[],
  now: Date,
  snapshot: CalendarSnapshot | null,
  settings: MeetingSettings,
  window: { from: Date; to: Date },
): AgendaEvent[] {
  const fromMs = window.from.getTime();
  const toMs = window.to.getTime();
  const nowMs = now.getTime();

  // Merge pass: one agenda row per meeting, sources accumulated.
  const merged = new Map<
    string,
    { row: CalendarEventRow; start: Date; end: Date; sources: Set<string> }
  >();
  for (const row of events) {
    const times = eventTimes(row.body);
    if (!times) continue;
    const startMs = times.start.getTime();
    if (startMs < fromMs || startMs > toMs) continue;
    if (!stillOnCalendar(row, times.start, snapshot)) continue;
    const key = `${times.start.toISOString()}|${(row.subject ?? "").trim().toLowerCase()}`;
    const end = times.end ?? new Date(startMs + DEFAULT_MEETING_MS);
    const existing = merged.get(key);
    if (existing) {
      if (row.threadId) existing.sources.add(row.threadId);
      continue;
    }
    merged.set(key, {
      row,
      start: times.start,
      end,
      sources: new Set(row.threadId ? [row.threadId] : []),
    });
  }

  const prepSince = nowMs - PREP_LOOKBACK_DAYS * DAY_MS;
  const agenda: AgendaEvent[] = [];
  for (const { row, start, end, sources } of merged.values()) {
    const organizer = row.sender || null;
    const attendees = parseAttendees(row.recipients);
    const people = new Set([organizer, ...attendees].filter((p): p is string => p !== null));
    const prepSignals = candidates.filter(
      (c) =>
        people.has(c.sender) &&
        PREP_DISPOSITIONS.has(c.disposition) &&
        Date.parse(c.receivedAt) >= prepSince &&
        Date.parse(c.receivedAt) <= nowMs,
    );
    agenda.push({
      id: row.id,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      title: row.subject?.trim() || "Meeting",
      location: eventLocation(row.body),
      organizer,
      attendees,
      sources: [...sources].sort(),
      needsPrep:
        settings.enabled && nowMs >= prepDueAt(start, settings).getTime() && nowMs < end.getTime(),
      prep: {
        signals: prepSignals
          .map((c) => ({ id: c.id, sender: c.sender, receivedAt: c.receivedAt }))
          .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)),
      },
    });
  }
  return agenda.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
