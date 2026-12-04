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
