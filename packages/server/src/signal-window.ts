/**
 * The `?range=&since=&until=` window shared by GET /signals and GET /digest.
 * `range` is one of 1h|4h|12h|today|7d|30d|all; `since`/`until` are explicit
 * ISO bounds that override `range` for their side. Returns null when no window
 * parameter was given at all — callers decide what "no window" means.
 */

/** Hour-granularity ranges, checked before RANGE_DAYS so "today" stays distinct. */
const RANGE_HOURS: Record<string, number> = {
  "1h": 1,
  "4h": 4,
  "12h": 12,
};

const RANGE_DAYS: Record<string, number | null> = {
  today: 0,
  "7d": 7,
  "30d": 30,
  all: null,
};

export interface SignalWindow {
  /** ISO lower bound on receivedAt, or null for unbounded. */
  readonly since: string | null;
  /** ISO upper bound on receivedAt, or null for unbounded. */
  readonly until: string | null;
}

export interface WindowQuery {
  readonly range?: string | undefined;
  readonly since?: string | undefined;
  readonly until?: string | undefined;
}

/**
 * Resolve the query params to a window, or null when none were given.
 * `defaultRange` is used when a window is requested without `range` (e.g.
 * `/signals` treats a bare `?until=` as "today until then"); pass undefined
 * for callers where any window parameter alone defines the window.
 */
export function signalWindow(
  query: WindowQuery,
  defaultRange?: string,
  now: Date = new Date(),
): SignalWindow | null {
  const { range: rangeParam, since: sinceParam, until: untilParam } = query;
  if (rangeParam === undefined && sinceParam === undefined && untilParam === undefined) {
    return null;
  }

  const range = rangeParam ?? defaultRange ?? "today";
  let since: string | null;
  if (sinceParam !== undefined) {
    since = sinceParam;
  } else if (range in RANGE_HOURS) {
    since = new Date(now.getTime() - RANGE_HOURS[range]! * 3_600_000).toISOString();
  } else {
    const days = range in RANGE_DAYS ? (RANGE_DAYS[range] ?? null) : 0;
    if (days === null) {
      since = null;
    } else if (days === 0) {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      since = d.toISOString();
    } else {
      since = new Date(now.getTime() - days * 86_400_000).toISOString();
    }
  }

  return { since, until: untilParam ?? null };
}
