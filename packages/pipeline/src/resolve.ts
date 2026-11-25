/**
 * What a Direction's `resolve` rule does when the pull request or issue a
 * signal belongs to closes (pr-resolution spec). Pure: the caller supplies the
 * facts and the gates; this decides.
 *
 * Autonomy bounds the rule. `observe` records only. `acknowledge` marks the
 * signal seen. `trash` also moves the email to Trash: straight away at `send`,
 * after the operator approves at `draft`. A move to Trash passes every gate or
 * does not happen, and the first failed gate is named. A held signal (sensitive
 * topic, injection tripwire, a reply draft waiting) gets nothing automatic.
 */

import { type DirectionAutonomy, type ResolveRule, ResolveRuleSchema } from "@mind/core";
import { z } from "zod";

export type GitHubState = "open" | "closed" | "merged" | "unknown";

/** The first rule that fits this kind and state, in the order the Direction lists them. */
export function ruleFor(
  rules: readonly ResolveRule[],
  kind: "pr" | "issue",
  state: GitHubState,
): ResolveRule | null {
  const fits = (r: ResolveRule): boolean =>
    kind === "pr"
      ? (r.when === "pr_closed" && (state === "closed" || state === "merged")) ||
        (r.when === "pr_merged" && state === "merged")
      : r.when === "issue_closed" && state === "closed";
  return rules.find(fits) ?? null;
}

/**
 * The Direction's `on_absorb` rule, if it has one: what to do with an email the
 * Direction has absorbed. The first one written wins.
 */
export function absorbRuleFor(rules: readonly ResolveRule[]): ResolveRule | null {
  return rules.find((r) => r.when === "on_absorb") ?? null;
}

/**
 * True when a stored `resolve_rules` value (the JSON copy on the directions
 * row) holds an `on_absorb` rule. A value that does not parse counts as none.
 */
export function hasAbsorbRule(stored: string | null | undefined): boolean {
  if (!stored) return false;
  try {
    const parsed = z.array(ResolveRuleSchema).safeParse(JSON.parse(stored));
    return parsed.success && absorbRuleFor(parsed.data) !== null;
  } catch {
    return false;
  }
}

export interface ResolutionInput {
  readonly autonomy: DirectionAutonomy;
  readonly do: ResolveRule["do"];
  /** The signal's adapter can move mail to Trash. */
  readonly adapterCanTrash: boolean;
  /** The "Allow moving mail to Trash" switch, before the pause flag. */
  readonly mailboxWriteEnabled: boolean;
  readonly paused: boolean;
  /** Sensitive topic, injection tripwire, or a reply draft still waiting. */
  readonly held: boolean;
  /** The operator approved this move in the Queue. */
  readonly approved: boolean;
}

export type TrashGate = "adapter_cannot_trash" | "mailbox_write_disabled" | "paused";

export type Resolution =
  | { outcome: "observe" }
  | { outcome: "held" }
  | { outcome: "acknowledge" }
  | { outcome: "propose-trash" }
  | { outcome: "trash" }
  | { outcome: "blocked"; gate: TrashGate };

export function decideResolution(input: ResolutionInput): Resolution {
  if (input.autonomy === "observe") return { outcome: "observe" };
  if (input.held) return { outcome: "held" };
  if (input.do === "acknowledge") return { outcome: "acknowledge" };
  if (!input.adapterCanTrash) return { outcome: "blocked", gate: "adapter_cannot_trash" };
  if (input.autonomy === "draft" && !input.approved) return { outcome: "propose-trash" };
  if (!input.mailboxWriteEnabled) return { outcome: "blocked", gate: "mailbox_write_disabled" };
  if (input.paused) return { outcome: "blocked", gate: "paused" };
  return { outcome: "trash" };
}
