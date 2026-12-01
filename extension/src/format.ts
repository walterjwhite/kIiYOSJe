/** Pure display helpers. No vscode import, so they can be unit-tested. */

/**
 * The connector label. Account-scoped adapters already carry the account in
 * their id ("gmail:evalacct2"), so appending the account again would repeat
 * it. A plain adapter id ("gmail") gets the account appended.
 */
export function channelLabel(adapter: string, account: string | null | undefined): string {
  if (!account) return adapter;
  return adapter === account || adapter.endsWith(`:${account}`) ? adapter : `${adapter}:${account}`;
}

export type TimingBucket = "now" | "today" | "this-week" | "can-wait";

export const BUCKET_LABEL: Record<TimingBucket, string> = {
  now: "Now",
  today: "Today",
  "this-week": "This week",
  "can-wait": "Can wait",
};

/** "3 h ago", "2 d ago", "just now". */
export function ago(iso: string, now: number = Date.now()): string {
  const ms = now - Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const min = Math.round(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** A date and time in this computer's time zone, with how long ago: "2026/11/23 09:00:00 AM EST (3 h ago)". A dash when missing. */
export function stamp(iso: string, now: number = Date.now()): string {
  if (Number.isNaN(Date.parse(iso))) return "—";
  const since = ago(iso, now);
  return since ? `${formatTimestamp(iso)} (${since})` : formatTimestamp(iso);
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string | undefined): Intl.DateTimeFormat {
  const key = timeZone ?? "";
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
      timeZoneName: "short",
      ...(timeZone ? { timeZone } : {}),
    });
    formatters.set(key, formatter);
  }
  return formatter;
}

/**
 * The one way the UI writes a moment: `yyyy/mm/dd HH:MM:SS AM|PM zone`, for
 * example `2026/11/24 04:31:03 PM EST`, in this computer's time zone unless one
 * is given (tests do). The same text is used everywhere a timestamp is shown.
 *
 * A date with no time ("2026-11-24", such as a due date) is written `2026/11/24`,
 * because there is no time to invent and no zone to shift it through. Nothing
 * gives a dash; text that is not a date is returned as it came, so a value is
 * never hidden. Keep in step with timestamp-script.ts (a test compares them).
 */
export function formatTimestamp(
  value: string | number | Date | null | undefined,
  timeZone?: string,
): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string" && DATE_ONLY.test(value)) return value.replace(/-/g, "/");
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return typeof value === "string" ? value : "—";
  const parts = formatterFor(timeZone).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}/${part("month")}/${part("day")} ${part("hour")}:${part("minute")}:${part("second")} ${part("dayPeriod")} ${part("timeZoneName")}`;
}

/** Only the date of a moment, `yyyy/mm/dd`, in this computer's time zone unless one is given. */
export function formatDate(
  value: string | number | Date | null | undefined,
  timeZone?: string,
): string {
  const text = formatTimestamp(value, timeZone);
  const match = /^(\d{4}\/\d{2}\/\d{2})/.exec(text);
  return match?.[1] ?? text;
}

/** A runtime for people: "850 ms", "4.2 s", "2 min 5 s", "1 h 2 min". Empty for bad input. */
export function duration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)} s`;
  const totalSec = Math.round(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const min = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;
  if (h > 0) return min > 0 ? `${h} h ${min} min` : `${h} h`;
  return sec > 0 ? `${min} min ${sec} s` : `${min} min`;
}

/** The work context the server extracts from a signal (ci-failure-linking). */
export interface WorkContextLike {
  repo: string;
  branch: string | null;
  pr: number | null;
  issue: number | null;
  workflow: string | null;
}

/** "acme/widgets · fix/deploy · Deploy · PR #42" — empty string when there is none. */
export function workContextLabel(wc: WorkContextLike | null | undefined): string {
  if (!wc) return "";
  const parts = [wc.repo];
  if (wc.branch) parts.push(wc.branch);
  if (wc.workflow) parts.push(wc.workflow);
  if (wc.pr !== null) parts.push(`PR #${wc.pr}`);
  if (wc.issue !== null) parts.push(`issue #${wc.issue}`);
  return parts.join(" · ");
}

/** "Now · by 2026/11/14 03:00:00 PM EST" or just "Can wait". */
export function timingLabel(bucket: TimingBucket, actBy: string | null): string {
  const base = BUCKET_LABEL[bucket];
  if (!actBy || Number.isNaN(Date.parse(actBy))) return base;
  return `${base} · by ${formatTimestamp(actBy)}`;
}
