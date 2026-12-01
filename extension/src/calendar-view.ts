/**
 * The Calendar screen's pure helpers: range bounds, day grouping, and row
 * labels. No vscode import, so they are unit-tested. Spec:
 * .kiro/specs/calendar-view.
 */

import { formatDate, formatTimestamp } from "./format.js";
import { localDate } from "./queue-view.js";

/** One event from GET /calendar. */
export interface AgendaEvent {
  id: string;
  startsAt: string;
  endsAt: string;
  title: string;
  location: string | null;
  organizer: string | null;
  attendees: string[];
  sources: string[];
  needsPrep: boolean;
  prep: { signals: { id: string; sender: string; receivedAt: string }[] };
}

export type CalendarRange = "today" | "workweek" | "week" | "multweek";

export const RANGE_LABEL: Record<CalendarRange, string> = {
  today: "Today",
  workweek: "Work week",
  week: "Week",
  multweek: "Multi-week",
};

export const DEFAULT_RANGE: CalendarRange = "workweek";

const DAY_MS = 86_400_000;

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** Monday 00:00 of the week containing `d` (local time). */
function mondayOf(d: Date): Date {
  const x = startOfDay(d);
  // getDay(): Sunday is 0; shift so Monday is the week's start.
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

/**
 * The [from, to) window a range selection asks the server for. Today and Work
 * week are local-day windows; Week and Multi-week roll forward from now.
 */
export function rangeBounds(
  range: CalendarRange,
  now: Date = new Date(),
): { from: Date; to: Date } {
  switch (range) {
    case "today": {
      const from = startOfDay(now);
      return { from, to: new Date(from.getTime() + DAY_MS) };
    }
    case "workweek": {
      const from = mondayOf(now);
      return { from, to: new Date(from.getTime() + 5 * DAY_MS) };
    }
    case "week":
      return { from: now, to: new Date(now.getTime() + 7 * DAY_MS) };
    case "multweek":
      return { from: now, to: new Date(now.getTime() + 28 * DAY_MS) };
  }
}

export interface DayGroup {
  /** Local calendar day, YYYY-MM-DD — the grouping key. */
  readonly day: string;
  /** "Tue 2026/12/01" — weekday plus the shared date format. */
  readonly label: string;
  readonly events: AgendaEvent[];
}

/**
 * Events grouped by the local day they start on, days in order, events inside
 * each day by start. An event whose start does not parse lands on no day —
 * it is dropped rather than shown under a wrong heading.
 */
export function groupByDay(events: readonly AgendaEvent[]): DayGroup[] {
  const groups = new Map<string, AgendaEvent[]>();
  for (const ev of events) {
    if (Number.isNaN(Date.parse(ev.startsAt))) continue;
    const day = localDate(new Date(ev.startsAt));
    const list = groups.get(day) ?? [];
    list.push(ev);
    groups.set(day, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, list]) => {
      const [y, m, d] = day.split("-").map(Number);
      const date = new Date(y as number, (m as number) - 1, d as number, 12);
      const weekday = date.toLocaleDateString("en-US", { weekday: "short" });
      return { day, label: `${weekday} ${formatDate(date)}`, events: list };
    });
}

/**
 * The row's time span: "2026/12/01 09:00:00 AM EST – 11:00:00 AM EST" on one
 * local day, full stamps when it crosses midnight — the same shape the goal
 * time blocks use (time-blocks.ts on the #70 branch; kept local until it lands).
 */
export function eventTimeLabel(event: Pick<AgendaEvent, "startsAt" | "endsAt">): string {
  const s = formatTimestamp(event.startsAt);
  const e = formatTimestamp(event.endsAt);
  if (Number.isNaN(Date.parse(event.startsAt)) || Number.isNaN(Date.parse(event.endsAt))) {
    return `${s} – ${e}`;
  }
  if (formatDate(event.startsAt) !== formatDate(event.endsAt)) return `${s} – ${e}`;
  const clock = (t: string) => t.slice(t.indexOf(" ") + 1);
  return `${formatDate(event.startsAt)} ${clock(s)} – ${clock(e)}`;
}
