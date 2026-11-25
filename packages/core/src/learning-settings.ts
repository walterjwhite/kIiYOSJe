/**
 * When the learning loop runs on its own.
 *
 * The loop reads a week of decisions and may call the configured model for an
 * insight, so it runs overnight, when the operator is least likely to be using
 * the app or the extension. The default window is 00:00 to 04:00 in the
 * server's local time zone. It also runs when the system is idle and enough new
 * decisions have arrived (idleMinutes, minNewDecisions, minGapMinutes). Change
 * these in the extension's Settings, or by editing `learning.yml` in the
 * config directory.
 */

import { join } from "node:path";
import { z } from "zod";
import { configDir, ensureDirs } from "./config.js";
import { readYamlFile, writeYamlFile } from "./yaml-file.js";

const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use 24-hour HH:MM, e.g. 04:00");

export const LearningSettingsSchema = z.object({
  /** Start of the nightly window, local time, 24-hour HH:MM. */
  windowStart: TimeOfDay,
  /** End of the nightly window (exclusive). May be earlier than the start to cross midnight. */
  windowEnd: TimeOfDay,
  /** Also run when the system has been quiet and enough new decisions have come in. */
  idleEnabled: z.boolean().default(true),
  /** Minutes with no activity before the system counts as idle. */
  idleMinutes: z.number().int().min(1).max(240).default(10),
  /** New decisions (sent, discarded, moved) since the last run needed to trigger an idle run. */
  minNewDecisions: z.number().int().min(1).max(1000).default(5),
  /** Least minutes between any two runs started by the idle trigger. */
  minGapMinutes: z.number().int().min(5).max(1440).default(60),
  /**
   * Days a proposal you accepted or rejected keeps an identical one from coming back.
   * The 30-day default avoids asking the same question every night.
   */
  reproposeAfterDays: z.number().int().min(1).max(365).default(30),
});
export type LearningSettings = z.output<typeof LearningSettingsSchema>;
export type LearningSettingsInput = z.input<typeof LearningSettingsSchema>;

export const DEFAULT_LEARNING_SETTINGS: LearningSettings = {
  windowStart: "00:00",
  windowEnd: "04:00",
  idleEnabled: true,
  idleMinutes: 10,
  minNewDecisions: 5,
  minGapMinutes: 60,
  reproposeAfterDays: 30,
};

export function learningSettingsPath(): string {
  return join(configDir(), "learning.yml");
}

export function learningSettings(): LearningSettings {
  const stored: unknown = readYamlFile(learningSettingsPath()) ?? {};
  const merged = {
    ...DEFAULT_LEARNING_SETTINGS,
    ...(typeof stored === "object" && stored ? stored : {}),
  };
  const parsed = LearningSettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_LEARNING_SETTINGS;
}

export function writeLearningSettings(settings: LearningSettings): void {
  ensureDirs();
  const path = learningSettingsPath();
  writeYamlFile(path, { ...settings });
}

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/**
 * True when `now` (local time) is inside the window. The end is exclusive.
 * A window whose end is before its start crosses midnight (22:00 to 02:00).
 * Equal start and end means the whole day.
 */
export function isWithinLearningWindow(
  now: Date,
  settings: Pick<LearningSettings, "windowStart" | "windowEnd"> = learningSettings(),
): boolean {
  const start = minutes(settings.windowStart);
  const end = minutes(settings.windowEnd);
  const at = now.getHours() * 60 + now.getMinutes();
  if (start === end) return true;
  return start < end ? at >= start && at < end : at >= start || at < end;
}
