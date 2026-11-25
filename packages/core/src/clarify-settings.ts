/**
 * Settings for open questions and the conversations they start
 * (spec: .kiro/specs/conversations). Stored in `clarify.json` in the config
 * directory and changed in the extension's Settings.
 *
 * `reviewBeforeSend` is the one that matters most. When it is on (the default) every
 * message the agent would send in a conversation waits in the Queue, where the
 * operator can approve it, edit it first, or discard it. When it is off the agent
 * may send on its own, but only fixed text and the questions the operator already
 * accepted, and only when the matched Direction is at `autonomy: send` and every send
 * gate is open. Free-form model text is never sent without review.
 */

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { configDir, ensureDirs } from "./config.js";

export const ClarifySettingsSchema = z.object({
  /** Hold every message the agent would send, for the operator to approve or edit. */
  reviewBeforeSend: z.boolean().default(true),
  /**
   * Accept new model-suggested questions without asking once at least this share of
   * the last `trustWindow` decided suggestions were accepted. `null` never auto-accepts.
   */
  autoAcceptThreshold: z.number().min(0.5).max(1).nullable().default(null),
  /** How many recent suggestion decisions the threshold looks at (at least 10 must exist). */
  trustWindow: z.number().int().min(10).max(200).default(20),
  /** Most messages the agent writes in one conversation before it hands back. */
  maxAgentMessages: z.number().int().min(1).max(10).default(3),
  /** Most messages the agent sends on its own per day, across conversations. */
  maxAutoPerDay: z.number().int().min(0).max(100).default(10),
  /** A conversation with no reply for this many hours ends as expired and is shown once. */
  expireHours: z.number().int().min(1).max(720).default(72),
});
export type ClarifySettings = z.output<typeof ClarifySettingsSchema>;

export const DEFAULT_CLARIFY_SETTINGS: ClarifySettings = {
  reviewBeforeSend: true,
  autoAcceptThreshold: null,
  trustWindow: 20,
  maxAgentMessages: 3,
  maxAutoPerDay: 10,
  expireHours: 72,
};

export function clarifySettingsPath(): string {
  return join(configDir(), "clarify.json");
}

export function clarifySettings(): ClarifySettings {
  let stored: unknown = {};
  try {
    stored = JSON.parse(readFileSync(clarifySettingsPath(), "utf8"));
  } catch {
    /* no file yet */
  }
  const merged = {
    ...DEFAULT_CLARIFY_SETTINGS,
    ...(typeof stored === "object" && stored ? stored : {}),
  };
  const parsed = ClarifySettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_CLARIFY_SETTINGS;
}

export function writeClarifySettings(settings: ClarifySettings): void {
  ensureDirs();
  const path = clarifySettingsPath();
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(settings, null, 2), { mode: 0o600 });
  renameSync(tmp, path);
}
