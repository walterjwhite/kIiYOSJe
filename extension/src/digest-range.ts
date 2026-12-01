/**
 * The Digest's range selection, shared by the Overview and every per-section
 * page so picking "7 days" on one carries to the others. Same values and
 * labels as the Signals range control; sent to GET /digest as `?range=`.
 */

export type DigestRange = "1h" | "4h" | "12h" | "today" | "7d" | "30d" | "all";

export const DIGEST_RANGES: readonly DigestRange[] = [
  "1h",
  "4h",
  "12h",
  "today",
  "7d",
  "30d",
  "all",
];

export const RANGE_LABEL: Record<DigestRange, string> = {
  "1h": "Last hour",
  "4h": "Last 4 hours",
  "12h": "Last 12 hours",
  today: "Today",
  "7d": "7 days",
  "30d": "30 days",
  all: "All",
};

/**
 * "All" is the default: the digest has always shown every unread filed signal,
 * and `range=all` is exactly that — plus the filedTotal the server now reports.
 */
let current: DigestRange = "all";

export function getDigestRange(): DigestRange {
  return current;
}

export function isDigestRange(r: unknown): r is DigestRange {
  return typeof r === "string" && (DIGEST_RANGES as readonly string[]).includes(r);
}

export function setDigestRange(range: DigestRange): void {
  current = range;
}

/** The apiFetch path for the current selection. */
export function digestQuery(): string {
  return `/digest?range=${current}`;
}

/** The segmented-control buttons for the current selection. */
export function rangeButtonsHtml(): string {
  return `<span class="seg">${DIGEST_RANGES.map(
    (r) =>
      `<button data-action="setRange" data-range="${r}" class="${r === current ? "on" : ""}">${RANGE_LABEL[r]}</button>`,
  ).join("")}</span>`;
}
