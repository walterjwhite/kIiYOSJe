/**
 * Time blocks on a goal: planned calendar time ("Tuesday 9–11 is for the
 * billing migration"). Pure helpers, no vscode import, so they are
 * unit-tested. Spec: .kiro/specs/time-blocks.
 */

import { formatDate, formatTimestamp } from "./format.js";

/** One row of GET /thoughts/:id/blocks. Times are UTC ISO. */
export interface TimeBlock {
  id: string;
  thoughtId: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

// A datetime-local input's value: "YYYY-MM-DDTHH:mm" or "…THH:mm:ss", local time.
const LOCAL_DT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * A datetime-local value as a UTC ISO string, or null when it is not a real
 * local date and time. The input has no zone, so it is read in this computer's
 * time zone — the same place the block will be shown.
 */
export function blockInputToIso(value: string): string | null {
  const m = LOCAL_DT.exec(value.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((p) => Number(p ?? 0));
  const date = new Date(
    y as number,
    (mo as number) - 1,
    d as number,
    h as number,
    mi as number,
    s as number,
  );
  if (
    date.getFullYear() !== y ||
    date.getMonth() !== (mo as number) - 1 ||
    date.getDate() !== d ||
    date.getHours() !== h ||
    date.getMinutes() !== mi
  ) {
    return null;
  }
  return date.toISOString();
}

/** Why a block's range cannot be saved, or undefined when it can. */
export function blockRangeError(startsAt: string, endsAt: string): string | undefined {
  const s = Date.parse(startsAt);
  const e = Date.parse(endsAt);
  if (Number.isNaN(s) || Number.isNaN(e)) return "Enter both a start and an end time.";
  if (e <= s) return "The end must be after the start.";
  return undefined;
}

/**
 * A block's span as local text: "2026/12/01 9:00:00 AM EST – 11:00:00 AM EST"
 * on one day, full stamps when it crosses midnight. `timeZone` is for tests.
 */
export function formatBlockRange(startsAt: string, endsAt: string, timeZone?: string): string {
  if (Number.isNaN(Date.parse(startsAt)) || Number.isNaN(Date.parse(endsAt))) {
    return `${formatTimestamp(startsAt, timeZone)} – ${formatTimestamp(endsAt, timeZone)}`;
  }
  const s = formatTimestamp(startsAt, timeZone);
  const e = formatTimestamp(endsAt, timeZone);
  if (formatDate(startsAt, timeZone) !== formatDate(endsAt, timeZone)) return `${s} – ${e}`;
  const clock = (t: string) => t.slice(t.indexOf(" ") + 1);
  return `${formatDate(startsAt, timeZone)} ${clock(s)} – ${clock(e)}`;
}
