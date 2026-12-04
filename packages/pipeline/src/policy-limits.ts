/**
 * Evaluates policy limits against in-memory, windowed counters.
 *
 * Counters live in the server process only — a restart resets them, which
 * is the fail-safe direction for rate/budget limits (the provider-side
 * gates in rate-limits.ts still apply underneath). Per the spec's open
 * question, windows are preferred over a `policy_usage` table; if durable
 * accounting is ever needed it lands as a migration, not here.
 *
 * Tiers: the YAML `tiers` list is the *granted* ladder. The effective tier
 * is the highest-index tier whose conditions the supplied `TierStats`
 * satisfy and that has not been demoted at runtime. Demotion is automatic
 * and fail-safe (`demote`); re-promotion is operator-driven (a YAML edit
 * or `resetDemotion`), never automatic.
 */

import type { Policy, PolicyLimit, TierStats, TrustTier } from "@mind/core";
import { operatorTimeZone } from "@mind/core";

const WINDOW_MS = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
} as const;

const MAX_WINDOW_MS = WINDOW_MS.week;

export interface LimitContext {
  /** ms epoch; injectable for tests. Defaults to Date.now(). */
  now?: number;
  /** Target values for `scope` limits, keyed by the limit's `key`. */
  scopeValues?: Record<string, string> | undefined;
  /** Size of the pending action for `approvalAbove` (count/tokens/cents). */
  actionSize?: number | undefined;
  /** Units this action will consume, for `budget` limits. */
  budgetUnits?: { tokens?: number; cents?: number } | undefined;
  /** IANA zone for `schedule` limits; defaults to the limit's own
   *  `timezone`, then the operator's `time.yml` setting, then system local. */
  timezone?: string | undefined;
}

export type LimitVerdict =
  | { kind: "allow" }
  | { kind: "defer"; reason: string; retryAfterMs: number }
  | { kind: "needs-approval"; reason: string }
  | { kind: "deny"; reason: string };

interface BudgetEntry {
  t: number;
  tokens: number;
  cents: number;
}

interface PolicyCounters {
  /** Timestamps of allowed actions — feeds `rate` limits. */
  events: number[];
  /** Consumption log — feeds `budget` limits. */
  budget: BudgetEntry[];
  /** Per-target timestamps — feeds `scope` limits, keyed `${limitKey}=${target}`. */
  scopes: Map<string, number[]>;
  inFlight: number;
  /** Highest tier index suppressed by an automatic demotion (-1 = none). */
  demotionFloor: number;
}

function countersFor(map: Map<string, PolicyCounters>, id: string): PolicyCounters {
  let c = map.get(id);
  if (!c) {
    c = { events: [], budget: [], scopes: new Map(), inFlight: 0, demotionFloor: -1 };
    map.set(id, c);
  }
  return c;
}

function inWindow(events: readonly number[], windowMs: number, now: number): number[] {
  const cutoff = now - windowMs;
  return events.filter((t) => t > cutoff);
}

/** Time until enough of the oldest in-window entries expire to free `needed` units. */
function budgetRetryAfter(
  entries: readonly BudgetEntry[],
  unit: "tokens" | "cents",
  needed: number,
  windowMs: number,
  now: number,
): number {
  const cutoff = now - windowMs;
  const recent = entries.filter((e) => e.t > cutoff && e[unit] > 0).sort((a, b) => a.t - b.t);
  let freed = 0;
  for (const e of recent) {
    freed += e[unit];
    if (freed >= needed) return Math.max(0, windowMs - (now - e.t));
  }
  return windowMs;
}

// ── schedule (wall-clock windows) ─────────────────────────────────────────

interface LocalParts {
  year: number;
  month: number;
  day: number;
  /** Minutes since local midnight. */
  minutes: number;
  second: number;
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function dtfFor(tz: string | undefined): Intl.DateTimeFormat {
  const key = tz ?? "";
  let f = dtfCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    dtfCache.set(key, f);
  }
  return f;
}

/** Wall-clock reading of `epochMs` in `tz` (undefined = system local). */
function localParts(tz: string | undefined, epochMs: number): LocalParts {
  const parts = Object.fromEntries(
    dtfFor(tz)
      .formatToParts(epochMs)
      .filter((p) => p.type !== "literal")
      .map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts["year"]),
    month: Number(parts["month"]),
    day: Number(parts["day"]),
    minutes: Number(parts["hour"]) * 60 + Number(parts["minute"]),
    second: Number(parts["second"]),
  };
}

const hhmm = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

/** Is local minute-of-day `m` inside `[start, end)`; end < start wraps midnight. */
function inScheduleRange(m: number, start: string, end: string): boolean {
  const s = hhmm(start);
  const e = hhmm(end);
  return s < e ? m >= s && m < e : m >= s || m < e;
}

/**
 * Epoch ms of a wall-clock time `wallUtcMs` (a Date.UTC timestamp treated as
 * local wall time) in `tz`. Fixed-point on the zone offset; three passes is
 * exact except inside a DST transition, where it lands within the shift.
 */
function zonedEpochMs(tz: string | undefined, wallUtcMs: number): number {
  let guess = wallUtcMs;
  for (let i = 0; i < 3; i++) {
    const p = localParts(tz, guess);
    const shownWall = Date.UTC(p.year, p.month - 1, p.day, 0, p.minutes, p.second);
    const diff = wallUtcMs - shownWall;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

/**
 * Epoch ms when the deny range `[start, end)` containing `parts` ends.
 * The end falls on the local date the range finishes: same day for a
 * non-wrapping range or the morning half of a wrap, next day for the
 * evening half.
 */
function scheduleEndEpoch(
  tz: string | undefined,
  parts: LocalParts,
  start: string,
  end: string,
): number {
  const s = hhmm(start);
  const e = hhmm(end);
  const nextDay = s > e && parts.minutes >= s;
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day + (nextDay ? 1 : 0), 0, e);
  return zonedEpochMs(tz, wall);
}

function tierSatisfied(tier: TrustTier, stats: TierStats | undefined): boolean {
  const { after } = tier;
  if (after.approvedActions !== undefined) {
    if ((stats?.approvedActions ?? 0) < after.approvedActions) return false;
  }
  if (after.overrideRateBelow !== undefined) {
    const rate = stats?.overrideRate;
    if (rate === undefined || rate > after.overrideRateBelow) return false;
  }
  if (after.daysClean !== undefined) {
    if ((stats?.daysClean ?? 0) < after.daysClean) return false;
  }
  return true;
}

export class PolicyRuntime {
  private readonly counters = new Map<string, PolicyCounters>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** The limits currently in force: highest satisfied, non-demoted tier, else base. */
  effectiveLimits(policyId: string, policy: Policy, stats?: TierStats): PolicyLimit[] {
    const c = countersFor(this.counters, policyId);
    const tiers = policy.tiers ?? [];
    let best = -1;
    for (let i = 0; i < tiers.length; i++) {
      if (i <= c.demotionFloor) continue;
      if (tierSatisfied(tiers[i] as TrustTier, stats)) best = i;
    }
    return best >= 0 ? (tiers[best] as TrustTier).limits : policy.limits;
  }

  /**
   * Evaluate every effective limit; the first non-allow verdict wins.
   * Limits are checked in file order — deterministic.
   */
  evaluate(
    policyId: string,
    policy: Policy,
    ctx: LimitContext = {},
    stats?: TierStats,
  ): LimitVerdict {
    const now = ctx.now ?? this.now();
    const c = countersFor(this.counters, policyId);
    c.events = c.events.filter((t) => t > now - MAX_WINDOW_MS);
    c.budget = c.budget.filter((e) => e.t > now - MAX_WINDOW_MS);

    for (const limit of this.effectiveLimits(policyId, policy, stats)) {
      const verdict = this.checkLimit(limit, c, ctx, now);
      if (verdict.kind !== "allow") return verdict;
    }
    return { kind: "allow" };
  }

  private checkLimit(
    limit: PolicyLimit,
    c: PolicyCounters,
    ctx: LimitContext,
    now: number,
  ): LimitVerdict {
    switch (limit.kind) {
      case "rate": {
        const windowMs = WINDOW_MS[limit.per];
        const recent = inWindow(c.events, windowMs, now);
        if (recent.length >= limit.max) {
          const oldest = recent[0] as number;
          return {
            kind: "defer",
            reason: `rate limit: ${limit.max}/${limit.per}`,
            retryAfterMs: Math.max(0, windowMs - (now - oldest)),
          };
        }
        return { kind: "allow" };
      }
      case "budget": {
        const windowMs = WINDOW_MS[limit.per];
        const cutoff = now - windowMs;
        const used = c.budget
          .filter((e) => e.t > cutoff)
          .reduce((sum, e) => sum + e[limit.unit], 0);
        const incoming = ctx.budgetUnits?.[limit.unit] ?? 0;
        if (used + incoming > limit.max) {
          return {
            kind: "defer",
            reason: `budget exhausted: ${limit.unit} ${limit.per}`,
            retryAfterMs: budgetRetryAfter(
              c.budget,
              limit.unit,
              used + incoming - limit.max,
              windowMs,
              now,
            ),
          };
        }
        return { kind: "allow" };
      }
      case "concurrency": {
        if (c.inFlight >= limit.max) {
          return { kind: "defer", reason: "concurrency limit", retryAfterMs: 1_000 };
        }
        return { kind: "allow" };
      }
      case "approvalAbove": {
        const size =
          ctx.actionSize ?? (limit.metric === "count" ? 1 : (ctx.budgetUnits?.[limit.metric] ?? 0));
        if (size > limit.value) {
          return {
            kind: "needs-approval",
            reason: `approval required above ${limit.metric} ${limit.value}`,
          };
        }
        return { kind: "allow" };
      }
      case "scope": {
        const target = ctx.scopeValues?.[limit.key];
        if (target === undefined) {
          return { kind: "deny", reason: `scope '${limit.key}' not evaluable` };
        }
        const windowMs = WINDOW_MS[limit.per];
        const key = `${limit.key}=${target}`;
        const list = c.scopes.get(key) ?? [];
        const recent = inWindow(list, windowMs, now);
        if (recent.length >= limit.max) {
          const oldest = recent[0] as number;
          return {
            kind: "defer",
            reason: `scope '${limit.key}'=${target}: ${limit.max}/${limit.per}`,
            retryAfterMs: Math.max(0, windowMs - (now - oldest)),
          };
        }
        return { kind: "allow" };
      }
      case "schedule": {
        const tz = ctx.timezone ?? limit.timezone ?? operatorTimeZone();
        let parts: LocalParts;
        try {
          parts = localParts(tz, now);
        } catch {
          // An invalid IANA name in the policy or settings fails closed.
          return { kind: "deny", reason: "schedule: invalid timezone" };
        }
        const containing = limit.deny.filter(([s, e]) => inScheduleRange(parts.minutes, s, e));
        if (containing.length === 0) return { kind: "allow" };
        if (limit.mode === "deny") {
          return { kind: "deny", reason: "schedule: inside denied window" };
        }
        let retryAfterMs = Number.POSITIVE_INFINITY;
        for (const [s, e] of containing) {
          retryAfterMs = Math.min(retryAfterMs, scheduleEndEpoch(tz, parts, s, e) - now);
        }
        return {
          kind: "defer",
          reason: "schedule: inside denied window",
          retryAfterMs: Math.max(1_000, retryAfterMs),
        };
      }
    }
  }

  /**
   * Record an allowed action: rate/budget/scope counters. Call after the
   * action actually runs — a denied or deferred check must not consume
   * budget. `begin`/`end` bracket async work for `concurrency`.
   */
  commit(policyId: string, ctx: LimitContext = {}): void {
    const now = ctx.now ?? this.now();
    const c = countersFor(this.counters, policyId);
    c.events.push(now);
    c.budget.push({
      t: now,
      tokens: ctx.budgetUnits?.tokens ?? 0,
      cents: ctx.budgetUnits?.cents ?? 0,
    });
    if (ctx.scopeValues) {
      for (const [key, target] of Object.entries(ctx.scopeValues)) {
        const mapKey = `${key}=${target}`;
        const list = c.scopes.get(mapKey) ?? [];
        list.push(now);
        c.scopes.set(mapKey, list);
      }
    }
  }

  /** Mark one in-flight action for `concurrency` limits. Pair with `end`. */
  begin(policyId: string): void {
    countersFor(this.counters, policyId).inFlight++;
  }

  end(policyId: string): void {
    const c = countersFor(this.counters, policyId);
    c.inFlight = Math.max(0, c.inFlight - 1);
  }

  /**
   * Automatic, fail-safe demotion: suppress tiers at or below the current
   * effective index. The YAML is not rewritten — granted trust stays in the
   * file, current trust lives here. Re-promotion is operator-driven.
   */
  demote(policyId: string, policy: Policy, stats?: TierStats): void {
    const c = countersFor(this.counters, policyId);
    const tiers = policy.tiers ?? [];
    if (tiers.length === 0) return;
    let current = -1;
    for (let i = 0; i < tiers.length; i++) {
      if (i <= c.demotionFloor) continue;
      if (tierSatisfied(tiers[i] as TrustTier, stats)) current = i;
    }
    c.demotionFloor = Math.max(c.demotionFloor, current);
  }

  /** Operator-confirmed reset after a demotion (or a fresh grant in YAML). */
  resetDemotion(policyId: string): void {
    countersFor(this.counters, policyId).demotionFloor = -1;
  }
}

let shared: PolicyRuntime | null = null;

/** The runtime the running server uses; tests construct their own. */
export function getPolicyRuntime(): PolicyRuntime {
  shared ??= new PolicyRuntime();
  return shared;
}
