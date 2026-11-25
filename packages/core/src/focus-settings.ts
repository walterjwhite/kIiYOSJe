/**
 * Settings for the Goal focus set, filing, and the digest. One small file each in the
 * config directory (`focus.yml`, `triage.yml`, `digest.yml`). See
 * `.kiro/specs/focus-and-triage`.
 */

import { z } from "zod";
import { readSettingsFile, writeSettingsFile } from "./settings-file.js";

// ── focus.yml ──────────────────────────────────────────────────────────────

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
  readSettingsFile("focus.yml", FocusSettingsSchema, DEFAULT_FOCUS_SETTINGS);
export const writeFocusSettings = (s: FocusSettings): void => writeSettingsFile("focus.yml", s);

// ── triage.yml ─────────────────────────────────────────────────────────────

export const TriageSettingsSchema = z.object({
  /** Whether adverts, news, and newsletters are filed to the digest at all. */
  filingEnabled: z.boolean().default(true),
  /** Least classifier confidence for filing. Below it the signal is handled as before. */
  filingConfidence: z.number().min(0.5).max(1).default(0.85),
});
export type TriageSettings = z.output<typeof TriageSettingsSchema>;
export const DEFAULT_TRIAGE_SETTINGS: TriageSettings = TriageSettingsSchema.parse({});

export const triageSettings = (): TriageSettings =>
  readSettingsFile("triage.yml", TriageSettingsSchema, DEFAULT_TRIAGE_SETTINGS);
export const writeTriageSettings = (s: TriageSettings): void => writeSettingsFile("triage.yml", s);

// ── digest.yml ─────────────────────────────────────────────────────────────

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
  readSettingsFile("digest.yml", DigestPreferencesSchema, DEFAULT_DIGEST_PREFERENCES);
export const writeDigestPreferences = (s: DigestPreferences): void =>
  writeSettingsFile("digest.yml", s);

// ── meetings.yml ───────────────────────────────────────────────────────────

const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use 24-hour HH:MM, e.g. 09:00");

/**
 * When a meeting shows up in the digest. Your working hours decide when you prepare: a
 * meeting that starts before your day begins, or within `earlyMinutes` after it, is prepared
 * at the end of the day before. Any other meeting is prepared when your day begins. Times are
 * local to the server.
 */
export const MeetingSettingsSchema = z.object({
  /** Show meetings in the digest at all. */
  enabled: z.boolean().default(true),
  /** Your working day starts at this time, 24-hour HH:MM. */
  startTime: TimeOfDay.default("09:00"),
  /** Your working day ends at this time, 24-hour HH:MM. */
  endTime: TimeOfDay.default("17:00"),
  /** A meeting starting this soon after startTime (or before it) is prepared the day before. */
  earlyMinutes: z.number().int().min(0).max(240).default(60),
  /** A meeting starting within this many minutes is marked as starting soon. */
  imminentMinutes: z.number().int().min(5).max(480).default(120),
});
export type MeetingSettings = z.output<typeof MeetingSettingsSchema>;
export const DEFAULT_MEETING_SETTINGS: MeetingSettings = MeetingSettingsSchema.parse({});

export const meetingSettings = (): MeetingSettings =>
  readSettingsFile("meetings.yml", MeetingSettingsSchema, DEFAULT_MEETING_SETTINGS);
export const writeMeetingSettings = (s: MeetingSettings): void =>
  writeSettingsFile("meetings.yml", s);
