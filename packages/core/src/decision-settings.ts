/**
 * How sure the classifier must be before a Direction acts without the operator.
 *
 * Each Direction has its own `confidenceMin`. The margin is added on top of it:
 * a signal whose confidence is at or above the threshold but within the margin
 * is held as a Thought instead of being absorbed or surfaced as the Direction
 * would. Confidence moves by a few points between runs, and between providers
 * serving the same model, so an answer that only just clears the threshold is
 * not trusted to act alone. 0 turns the margin off. The same file holds
 * `injectionModelCheck`. Stored in `decision.yml` in the config directory.
 */

import { join } from "node:path";
import { z } from "zod";
import { configDir } from "./config.js";
import { readSettingsFile, writeSettingsFile } from "./settings-file.js";

const FILE = "decision.yml";

export const DecisionSettingsSchema = z.object({
  /** Added to every Direction's confidence threshold, 0 to 0.2. */
  confidenceMargin: z.number().min(0).max(0.2).default(0.05),
  /**
   * Ask the classifier model, in the same call, whether the message tries to instruct the
   * assistant. A message it flags is held for you. It catches paraphrased attacks the
   * phrase list misses, at no extra model call. On by default; a small model will both miss
   * some attacks and flag some ordinary messages.
   */
  injectionModelCheck: z.boolean().default(true),
});
export type DecisionSettings = z.output<typeof DecisionSettingsSchema>;

export const DEFAULT_DECISION_SETTINGS: DecisionSettings = DecisionSettingsSchema.parse({});

export function decisionSettingsPath(): string {
  return join(configDir(), FILE);
}

export function decisionSettings(): DecisionSettings {
  return readSettingsFile(FILE, DecisionSettingsSchema, DEFAULT_DECISION_SETTINGS);
}

export function writeDecisionSettings(settings: DecisionSettings): void {
  writeSettingsFile(FILE, settings);
}

/** A Direction's threshold plus the margin, never above 1. */
export function effectiveConfidenceMin(
  confidenceMin: number,
  settings: DecisionSettings = decisionSettings(),
): number {
  return Math.min(1, confidenceMin + settings.confidenceMargin);
}
