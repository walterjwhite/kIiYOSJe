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

/** A date and time in this computer's locale and time zone, with how long ago: "23/11/2026, 09:00:00 (3 h ago)". A dash when missing. */
export function stamp(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  const since = ago(iso, now);
  return since ? `${new Date(t).toLocaleString()} (${since})` : new Date(t).toLocaleString();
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

/** "Now · by Fri, Nov 14, 3:00 PM" or just "Can wait". */
export function timingLabel(bucket: TimingBucket, actBy: string | null): string {
  const base = BUCKET_LABEL[bucket];
  if (!actBy) return base;
  const when = new Date(actBy);
  if (Number.isNaN(when.getTime())) return base;
  return `${base} · by ${when.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })}`;
}
