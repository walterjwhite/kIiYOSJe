/**
 * The two operator switches for writes that leave the machine on their own:
 *
 * - `sendEnabled`: Directions with `autonomy: send` may send a reply without
 *   approval. A reply the operator approves in the Queue does not need it.
 * - `mailboxWriteEnabled`: mind may move mail to Trash on its own
 *   (pr-resolution spec).
 * - `acknowledgeTrash`: the operator's Acknowledge on a mail signal also moves
 *   the email to Trash. The click is the approval, so the Direction's autonomy
 *   does not apply; capability, pause, and held still gate it.
 *
 * All are off by default and stored in `sending.yml` in the config directory.
 * When `MIND_SEND_ENABLED`, `MIND_MAILBOX_WRITE_ENABLED`, or
 * `MIND_ACK_TRASH_ENABLED` is set to "true" or "false", the environment
 * wins and the switch is reported as locked. The pause
 * flag stops them whatever they say. Reading lives in config.ts
 * (`globalSendEnabled`, `mailboxWriteEnabled`, `acknowledgeTrashEnabled`) so the
 * gates have no import cycle.
 */

import { z } from "zod";
import { envSwitch, sendingSettingsPath } from "./config.js";
import { readSettingsFile, writeSettingsFile } from "./settings-file.js";

export { sendingSettingsPath };

const FILE = "sending.yml";

export const SendingSettingsSchema = z.object({
  sendEnabled: z.boolean().default(false),
  mailboxWriteEnabled: z.boolean().default(false),
  acknowledgeTrash: z.boolean().default(false),
});
export type SendingSettings = z.output<typeof SendingSettingsSchema>;

export const DEFAULT_SENDING_SETTINGS: SendingSettings = SendingSettingsSchema.parse({});

export function sendingSettings(): SendingSettings {
  return readSettingsFile(FILE, SendingSettingsSchema, DEFAULT_SENDING_SETTINGS);
}

export function writeSendingSettings(settings: SendingSettings): void {
  writeSettingsFile(FILE, settings);
}

export interface SwitchState {
  /** What the gate uses, before the pause flag. */
  readonly enabled: boolean;
  /** True when the environment sets it, so Settings cannot change it. */
  readonly locked: boolean;
}

/** For Settings: each switch's effective value and whether the environment pins it. */
export function sendingState(): {
  send: SwitchState;
  mailboxWrite: SwitchState;
  acknowledgeTrash: SwitchState;
} {
  const stored = sendingSettings();
  const one = (env: string, fromFile: boolean): SwitchState => {
    const pinned = envSwitch(env);
    return pinned === null
      ? { enabled: fromFile, locked: false }
      : { enabled: pinned, locked: true };
  };
  return {
    send: one("MIND_SEND_ENABLED", stored.sendEnabled),
    mailboxWrite: one("MIND_MAILBOX_WRITE_ENABLED", stored.mailboxWriteEnabled),
    acknowledgeTrash: one("MIND_ACK_TRASH_ENABLED", stored.acknowledgeTrash),
  };
}
