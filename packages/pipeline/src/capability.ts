/**
 * The single capability decision point (spec: policies-effectors, Req 6).
 * Every action kind — comms replies and effector steps alike — is checked
 * here before it runs, identically.
 *
 * Precedence is tighten-only across three layers; the effective decision
 * is the most restrictive and denials always win:
 *
 *   1. direction binding — impact tags and autonomy clamp first
 *   2. global policy    — enabled flag, then typed limits via PolicyRuntime
 *   3. (effector step)  — per-step params tighten further; layer reserved
 *
 * Every verdict names its deciding layer so "why didn't it run" is
 * answerable from the event alone. Callers write the `events` row.
 */

import { IRREVERSIBLE_CAPABILITIES, impactAutonomyCeiling, logger } from "@mind/core";
import type { Capability, DirectionAutonomy, ImpactTag, TierStats } from "@mind/core";
import { DirectionAutonomy as A } from "@mind/core";
import { getPolicyRuntime, PolicyRuntime } from "./policy-limits.js";
import type { LimitContext, LimitVerdict } from "./policy-limits.js";
import { getPolicyStore } from "./policy-store.js";
import type { PolicyStore } from "./policy-store.js";

export type DecisionLayer = "direction" | "policy" | "effector";

export type CapabilityVerdict =
  | { decision: "allow"; layer: DecisionLayer; reason: string; policyId?: string }
  | {
      decision: "defer";
      layer: DecisionLayer;
      reason: string;
      policyId?: string;
      retryAfterMs?: number;
    }
  | { decision: "needs-approval"; layer: DecisionLayer; reason: string; policyId?: string }
  | { decision: "deny"; layer: DecisionLayer; reason: string; policyId?: string };

export interface CapabilityCheck {
  capability: Capability;
  /**
   * Id of the governing policy file. Required for every capability except
   * `comms:send`, whose absence means "existing comms gates apply" — this
   * layer neither loosens nor tightens them.
   */
  policy?: string | undefined;
  /** The binding Direction's ceilings. */
  direction?:
    | { impact?: readonly ImpactTag[] | undefined; autonomy?: DirectionAutonomy | undefined }
    | undefined;
  /** Forwarded to limit evaluation: scope targets, sizes, budget units. */
  limit?: Omit<LimitContext, "now"> | undefined;
  /** Evidence for trust-tier conditions (approved actions, override rate, clean days). */
  tierStats?: TierStats | undefined;
}

const AUTONOMY_RANK: Record<DirectionAutonomy, number> = { observe: 0, draft: 1, send: 2 };

function minAutonomy(a: DirectionAutonomy, b: DirectionAutonomy): DirectionAutonomy {
  return AUTONOMY_RANK[a] <= AUTONOMY_RANK[b] ? a : b;
}

function fromLimit(v: LimitVerdict, policyId: string): CapabilityVerdict {
  switch (v.kind) {
    case "allow":
      return { decision: "allow", layer: "policy", reason: "within limits", policyId };
    case "defer":
      return {
        decision: "defer",
        layer: "policy",
        reason: v.reason,
        policyId,
        retryAfterMs: v.retryAfterMs,
      };
    case "needs-approval":
      return { decision: "needs-approval", layer: "policy", reason: v.reason, policyId };
    case "deny":
      return { decision: "deny", layer: "policy", reason: v.reason, policyId };
  }
}

/**
 * Decide whether `req.capability` may run now. Pure with respect to the
 * store/runtime passed in — the shared singletons are the defaults the
 * pipeline uses; tests inject fakes.
 */
export function checkCapability(
  req: CapabilityCheck,
  store: PolicyStore = getPolicyStore(),
  runtime: PolicyRuntime = getPolicyRuntime(),
): CapabilityVerdict {
  const { capability, direction } = req;
  const impact = direction?.impact;

  // Layer 3→1 tighten-only: direction ceilings apply before any policy.
  if (impact?.includes("irreversible") && IRREVERSIBLE_CAPABILITIES.has(capability)) {
    return {
      decision: "deny",
      layer: "direction",
      reason: "clamped by direction impact: irreversible",
    };
  }

  if (direction?.autonomy !== undefined) {
    const ceiling = impactAutonomyCeiling(impact);
    const effective = ceiling ? minAutonomy(direction.autonomy, ceiling) : direction.autonomy;
    if (effective === A.observe) {
      return { decision: "deny", layer: "direction", reason: "direction autonomy: observe" };
    }
    if (effective !== A.send) {
      return {
        decision: "needs-approval",
        layer: "direction",
        reason: ceiling ? "clamped by direction impact" : "direction autonomy: draft",
      };
    }
  }

  // comms:send without a policy file falls through to the existing comms
  // gates — this layer must neither loosen nor tighten them (spec Req 1.4).
  if (req.policy === undefined) {
    if (capability === "comms:send") {
      return {
        decision: "allow",
        layer: "policy",
        reason: "no comms-send policy; comms gates apply",
      };
    }
    return { decision: "deny", layer: "policy", reason: "no governing policy" };
  }

  const policy = store.policies.get(req.policy);
  if (!policy) {
    return { decision: "deny", layer: "policy", reason: `policy '${req.policy}' not found` };
  }
  if (policy.governs !== capability) {
    return {
      decision: "deny",
      layer: "policy",
      reason: `policy '${req.policy}' governs ${policy.governs}, not ${capability}`,
    };
  }
  if (!policy.enabled) {
    return {
      decision: "deny",
      layer: "policy",
      reason: `policy '${req.policy}' disabled`,
      policyId: req.policy,
    };
  }

  const limitVerdict = runtime.evaluate(req.policy, policy, req.limit ?? {}, req.tierStats);
  const verdict = fromLimit(limitVerdict, req.policy);
  if (verdict.decision !== "allow") {
    logger.info(
      { capability, policy: req.policy, verdict: verdict.decision, reason: verdict.reason },
      "capability check",
    );
  }
  return verdict;
}
