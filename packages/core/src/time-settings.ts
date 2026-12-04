/**
 * Operator timezone for wall-clock policy windows (`schedule` limits).
 * One small file in the config directory (`time.yml`), same conventions as
 * the other settings modules: missing/invalid file → defaults, writes keep
 * comments. `null` means "use the system local zone".
 */

import { join } from "node:path";
import { z } from "zod";
import { configDir } from "./config.js";
import { readSettingsFile, writeSettingsFile } from "./settings-file.js";

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const TimeSettingsSchema = z
  .object({
    /** IANA timezone name (e.g. "America/Chicago"); null = system local. */
    timezone: z.string().min(1).nullable().default(null),
  })
  .refine((s) => s.timezone === null || isValidTimeZone(s.timezone), {
    message: "timezone must be an IANA name (e.g. America/Chicago)",
  });
export type TimeSettings = z.output<typeof TimeSettingsSchema>;
export const DEFAULT_TIME_SETTINGS: TimeSettings = TimeSettingsSchema.parse({});

export const timeSettingsPath = (): string => join(configDir(), "time.yml");

export const timeSettings = (): TimeSettings =>
  readSettingsFile("time.yml", TimeSettingsSchema, DEFAULT_TIME_SETTINGS);
export const writeTimeSettings = (s: TimeSettings): void => writeSettingsFile("time.yml", s);

/**
 * The configured IANA zone when it parses, else undefined — callers fall
 * back to the system local zone. An invalid stored value degrades to
 * system-local rather than failing, matching every other settings file.
 */
export function operatorTimeZone(): string | undefined {
  const tz = timeSettings().timezone;
  if (!tz) return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}
