/**
 * Settings for the Goal focus set, filing, and the digest. One small file each in the
 * config directory (`focus.json`, `triage.json`, `digest.json`). See
 * `.kiro/specs/focus-and-triage`.
 */

import { z } from "zod";
import { readSettingsFile, writeSettingsFile } from "./settings-file.js";

// ── focus.json ──────────────────────────────────────────────────────────────

export const FocusSettingsSchema = z.object({
  /** Goals that may be in focus at once. */
  limit: z.number().int().min(1).max(20).default(3),
  /** Days without activity before a Goal is offered back as "still want this?". */
  staleDays: z.number().int().min(7).max(365).default(30),
  /** A Later Goal whose deadline is this many days away or less resurfaces. */
  deadlineDays: z.number().int().min(1).max(60).default(3),
  /**
   * What happens to urgent messages outside the focus set while Focus mode is on:
   * shown at the next break (a message handled, a goal done, the next focus set,
   * Focus mode off), never until Focus mode is off, or straight away.
   */
  interruptions: z.enum(["breaks", "never", "immediately"]).default("breaks"),
  /** An urgent message due within this many minutes is shown at once whatever `interruptions` says. 0 turns it off. */
  breakThroughMinutes: z.number().int().min(0).max(240).default(30),
});
export type FocusSettings = z.output<typeof FocusSettingsSchema>;
export const DEFAULT_FOCUS_SETTINGS: FocusSettings = FocusSettingsSchema.parse({});

export const focusSettings = (): FocusSettings =>
  readSettingsFile("focus.json", FocusSettingsSchema, DEFAULT_FOCUS_SETTINGS);
export const writeFocusSettings = (s: FocusSettings): void => writeSettingsFile("focus.json", s);

// ── triage.json ─────────────────────────────────────────────────────────────

export const TriageSettingsSchema = z.object({
  /** Whether adverts, news, and newsletters are filed to the digest at all. */
  filingEnabled: z.boolean().default(true),
  /** Least classifier confidence for filing. Below it the signal is handled as before. */
  filingConfidence: z.number().min(0.5).max(1).default(0.85),
});
export type TriageSettings = z.output<typeof TriageSettingsSchema>;
export const DEFAULT_TRIAGE_SETTINGS: TriageSettings = TriageSettingsSchema.parse({});

export const triageSettings = (): TriageSettings =>
  readSettingsFile("triage.json", TriageSettingsSchema, DEFAULT_TRIAGE_SETTINGS);
export const writeTriageSettings = (s: TriageSettings): void => writeSettingsFile("triage.json", s);

// ── digest.json ─────────────────────────────────────────────────────────────

const Phrase = z.string().trim().min(2).max(80);

export const DigestPreferencesSchema = z.object({
  /** Words or phrases the operator wants to hear about. A match puts an item under "For you". */
  interests: z.array(Phrase).max(100).default([]),
  /** Words or phrases that move an item to the end. Nothing is hidden. */
  mute: z.array(Phrase).max(100).default([]),
});
export type DigestPreferences = z.output<typeof DigestPreferencesSchema>;
export const DEFAULT_DIGEST_PREFERENCES: DigestPreferences = DigestPreferencesSchema.parse({});

export const digestPreferences = (): DigestPreferences =>
  readSettingsFile("digest.json", DigestPreferencesSchema, DEFAULT_DIGEST_PREFERENCES);
export const writeDigestPreferences = (s: DigestPreferences): void =>
  writeSettingsFile("digest.json", s);
