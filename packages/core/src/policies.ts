/**
 * Policies and effectors: capability-gated agentic actions.
 * Spec: .kiro/specs/policies-effectors.
 *
 * Three YAML-backed concepts under configDir() (`policies/`, `effectors/`):
 *
 * - Policy: a named constraint on a capability class — `enabled` plus a
 *   closed set of typed limits and optional trust tiers.
 * - Effector: a reusable action recipe of ordered steps; each step names a
 *   capability and the policy that governs it.
 * - Impact tags: operator-declared ceilings on a Direction. The classifier
 *   never sets them — a hostile signal cannot lower its own ceiling.
 *
 * All three are data, evaluated by code. There is no policy language.
 */

import { z } from "zod";
import type { DirectionAutonomy } from "./types.js";

// ── Capabilities ────────────────────────────────────────────────────────────

/**
 * The closed vocabulary of action classes a policy or effector step may
 * govern. Irreversible verbs get their own capability so a policy can lock
 * them independently of the reversible verb (`net:write:github` vs
 * `net:write:github:merge`). Extending this list is a spec-level change,
 * not a config one — an unknown capability is a load problem, never a
 * silent no-op.
 */
export const CAPABILITIES = [
  "comms:send",
  "net:read:github",
  "net:write:github",
  "net:write:github:merge",
  "fs:read:workspace",
  "fs:write:workspace",
  "agent:run",
  "effector:webhook",
] as const;
export const CapabilitySchema = z.enum(CAPABILITIES);
export type Capability = z.infer<typeof CapabilitySchema>;

/** Capabilities whose effect cannot be undone once executed. */
export const IRREVERSIBLE_CAPABILITIES: ReadonlySet<Capability> = new Set([
  "net:write:github:merge",
]);

// ── Impact tags ─────────────────────────────────────────────────────────────

/**
 * Operator-declared stakes labels on a Direction. Drawn from a closed set;
 * never inferred by the classifier (same precedent as `sensitiveTopics`).
 */
export const IMPACT_TAGS = [
  "financial",
  "legal",
  "personnel",
  "security",
  "external-comms",
  "irreversible",
] as const;
export const ImpactTagSchema = z.enum(IMPACT_TAGS);
export type ImpactTag = z.infer<typeof ImpactTagSchema>;

/**
 * Effort — how thoroughly an action may spend (model tier, tokens, steps).
 * A request on a Direction or effector step; a policy's `maxEffort` is the
 * ceiling. Effective effort is min(request, ceiling) under tighten-only
 * precedence. Inert until the runner maps it to concrete knobs.
 */
export const EFFORT_LEVELS = ["low", "medium", "high"] as const;
export const EffortSchema = z.enum(EFFORT_LEVELS);
export type Effort = z.infer<typeof EffortSchema>;

/** Rank for min() comparisons: low=0, medium=1, high=2. */
export function effortRank(effort: Effort): number {
  return EFFORT_LEVELS.indexOf(effort);
}

/**
 * The autonomy ceiling an impact tag imposes on its Direction. Every tag
 * caps effective autonomy at `draft` — nothing tagged is ever auto-sent.
 * `irreversible` additionally makes irreversible-class capabilities
 * unreachable regardless of autonomy or policy state (enforced in the
 * capability check, not here).
 */
export const IMPACT_AUTONOMY_CEILING: DirectionAutonomy = "draft";

export function impactAutonomyCeiling(
  impact: readonly ImpactTag[] | undefined,
): DirectionAutonomy | null {
  return impact && impact.length > 0 ? IMPACT_AUTONOMY_CEILING : null;
}

// ── Policy limits ───────────────────────────────────────────────────────────

/**
 * The closed set of limit shapes. A need that does not fit is a sign of a
 * missing policy, not a missing operator — do not grow an expression
 * language here.
 */
export const PolicyLimitSchema = z.discriminatedUnion("kind", [
  /** N allowed actions per minute/hour/day, windowed like rate-limits.ts. */
  z.object({
    kind: z.literal("rate"),
    per: z.enum(["minute", "hour", "day"]),
    max: z.number().int().positive(),
  }),
  /** tokens or cents per day/week. `units` is what the caller reports. */
  z.object({
    kind: z.literal("budget"),
    unit: z.enum(["tokens", "cents"]),
    per: z.enum(["day", "week"]),
    max: z.number().positive(),
  }),
  /** Max actions executing at once. */
  z.object({
    kind: z.literal("concurrency"),
    max: z.number().int().positive(),
  }),
  /** Actions whose size metric exceeds `value` always need approval. */
  z.object({
    kind: z.literal("approvalAbove"),
    metric: z.enum(["count", "tokens", "cents"]),
    value: z.number().positive(),
  }),
  /** Per-target cap: at most `max` per window for each value of `key`
   *  (e.g. key "repo" or "host", supplied by the caller at check time). */
  z.object({
    kind: z.literal("scope"),
    key: z.string().min(1),
    per: z.enum(["minute", "hour", "day"]),
    max: z.number().int().positive(),
  }),
  /**
   * Wall-clock windows the action may not run inside — "never during
   * business hours", "overnight only". `deny` ranges are `"HH:MM"` 24-hour
   * times in `timezone` (an IANA name; omitted = the operator's `time.yml`
   * setting, then system local). A range whose start is after its end wraps
   * midnight. `mode: "defer"` (default) waits for the window's end;
   * `"deny"` fails closed for actions whose context expires before then.
   */
  z
    .object({
      kind: z.literal("schedule"),
      timezone: z.string().min(1).optional(),
      deny: z
        .array(
          z.tuple([
            z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
            z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
          ]),
        )
        .min(1),
      mode: z.enum(["defer", "deny"]).default("defer"),
    })
    .refine((o) => o.deny.every(([start, end]) => start !== end), {
      message: "a schedule range must have distinct start and end times",
    }),
]);
export type PolicyLimit = z.infer<typeof PolicyLimitSchema>;

// ── Trust tiers ─────────────────────────────────────────────────────────────

/**
 * Promotion conditions, closed set, AND-combined. The learning loop may
 * *suggest* a promotion; only the operator applies it (a YAML edit). A
 * guard trip or denial burst demotes automatically at runtime — the file
 * records granted trust, the runtime records current trust.
 */
export const TrustTierSchema = z.object({
  after: z
    .object({
      approvedActions: z.number().int().nonnegative().optional(),
      overrideRateBelow: z.number().min(0).max(1).optional(),
      daysClean: z.number().int().nonnegative().optional(),
    })
    .refine(
      (o) =>
        o.approvedActions !== undefined ||
        o.overrideRateBelow !== undefined ||
        o.daysClean !== undefined,
      { message: "a tier needs at least one condition" },
    ),
  /** The limits in force while this tier is the highest satisfied one. */
  limits: z.array(PolicyLimitSchema).default([]),
});
export type TrustTier = z.infer<typeof TrustTierSchema>;

/** Evidence the runtime needs to evaluate tier conditions. */
export interface TierStats {
  approvedActions?: number | undefined;
  overrideRate?: number | undefined;
  daysClean?: number | undefined;
}

// ── Policy ──────────────────────────────────────────────────────────────────

export const PolicySchema = z.object({
  name: z.string().min(1),
  /** The capability class this policy governs. */
  governs: CapabilitySchema,
  /**
   * Default false: every capability introduced by this spec is opt-in.
   * `comms:send` is the exception in practice — its policy composes with
   * the existing comms gates and can only tighten them.
   */
  enabled: z.boolean().default(false),
  /** Ceiling on the effort its capability may spend; requests clamp down. */
  maxEffort: EffortSchema.optional(),
  limits: z.array(PolicyLimitSchema).default([]),
  tiers: z.array(TrustTierSchema).optional(),
});
export type Policy = z.infer<typeof PolicySchema>;

// ── Effectors ───────────────────────────────────────────────────────────────

/** Step/effector params are a small typed map — never arbitrary code. */
export const EffectorParamSchema = z.union([z.string(), z.number(), z.boolean()]);
export type EffectorParam = z.infer<typeof EffectorParamSchema>;

export const EffectorStepSchema = z.object({
  kind: z.enum(["modelCall", "httpRequest", "adapterAction", "fsRead"]),
  capability: CapabilitySchema,
  /** Id of the policy file that governs this step. A missing policy denies. */
  policy: z.string().min(1),
  params: z.record(z.string(), EffectorParamSchema).optional(),
});
export type EffectorStep = z.infer<typeof EffectorStepSchema>;

export const EffectorSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  params: z.record(z.string(), EffectorParamSchema).optional(),
  steps: z.array(EffectorStepSchema).min(1),
});
export type Effector = z.infer<typeof EffectorSchema>;
