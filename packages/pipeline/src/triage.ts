/**
 * Whether a signal goes to the end-of-day digest instead of the Queue.
 * See `.kiro/specs/focus-and-triage` requirement 4. Pure.
 *
 * Filing hides a signal from the Queue until the digest is read, so it is the
 * riskier mistake: a missed message costs more than an extra Thought. Every
 * condition below only ever makes filing less likely, and any doubt means the
 * signal is handled as it was before.
 */

import type { TriageSettings } from "@mind/core";

export type Category = "action" | "meeting" | "news" | "newsletter" | "advert" | "other";

export interface FilingInput {
  readonly category: Category;
  readonly confidence: number;
  readonly signalKind: string;
  readonly hasCommitment: boolean;
  /** A deadline from the message or the model. */
  readonly hasDeadline: boolean;
  /** An operator-authored Direction that did not opt into digest filing matched, not just the catch-all. */
  readonly matchedAuthoredDirection: boolean;
  readonly isCalendarEvent: boolean;
  /** Held for a sensitive topic or possible injection. */
  readonly held: boolean;
  readonly settings: TriageSettings;
}

export type FilingDecision = { file: true; category: Category } | { file: false; why: string };

const FILEABLE: ReadonlySet<Category> = new Set(["news", "newsletter", "advert"]);
/** Kinds that expect nothing back. A question, task, thanks, or event never qualifies. */
const PASSIVE_KINDS: ReadonlySet<string> = new Set(["information", "other"]);

export function shouldFile(input: FilingInput): FilingDecision {
  if (!input.settings.filingEnabled) return { file: false, why: "filing is off" };
  if (!FILEABLE.has(input.category))
    return { file: false, why: "not an advert, news, or newsletter" };
  if (input.confidence < input.settings.filingConfidence)
    return { file: false, why: "low confidence" };
  if (!PASSIVE_KINDS.has(input.signalKind))
    return { file: false, why: "it expects something back" };
  if (input.hasCommitment) return { file: false, why: "it carries a commitment" };
  if (input.hasDeadline) return { file: false, why: "it has a deadline" };
  if (input.matchedAuthoredDirection) return { file: false, why: "an authored Direction matched" };
  if (input.isCalendarEvent) return { file: false, why: "it is a calendar event" };
  if (input.held) return { file: false, why: "it is held for review" };
  return { file: true, category: input.category };
}
