import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { globalSendEnabled, mailboxWriteEnabled, pause, resume } from "./config.js";
import {
  SendingSettingsSchema,
  sendingSettingsPath,
  sendingState,
  writeSendingSettings,
} from "./sending-settings.js";

const KEYS = [
  "MIND_CONFIG_DIR",
  "MIND_DATA_DIR",
  "MIND_SEND_ENABLED",
  "MIND_MAILBOX_WRITE_ENABLED",
];
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const key of KEYS) saved[key] = process.env[key];
  process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-sending-"));
  process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-sending-data-"));
  delete process.env["MIND_SEND_ENABLED"];
  delete process.env["MIND_MAILBOX_WRITE_ENABLED"];
});
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("sending settings", () => {
  it("are both off by default", () => {
    expect(globalSendEnabled()).toBe(false);
    expect(mailboxWriteEnabled()).toBe(false);
    expect(sendingState()).toEqual({
      send: { enabled: false, locked: false },
      mailboxWrite: { enabled: false, locked: false },
    });
  });

  it("turn on from the settings file when the environment does not say", () => {
    writeSendingSettings({ sendEnabled: true, mailboxWriteEnabled: true });
    expect(globalSendEnabled()).toBe(true);
    expect(mailboxWriteEnabled()).toBe(true);
  });

  it("follow the environment when it is set, and report the switch as locked", () => {
    writeSendingSettings({ sendEnabled: true, mailboxWriteEnabled: false });
    process.env["MIND_SEND_ENABLED"] = "false";
    process.env["MIND_MAILBOX_WRITE_ENABLED"] = "true";
    expect(globalSendEnabled()).toBe(false);
    expect(mailboxWriteEnabled()).toBe(true);
    expect(sendingState()).toEqual({
      send: { enabled: false, locked: true },
      mailboxWrite: { enabled: true, locked: true },
    });
  });

  it("are stopped by the pause flag whatever they say", () => {
    writeSendingSettings({ sendEnabled: true, mailboxWriteEnabled: true });
    pause();
    try {
      expect(globalSendEnabled()).toBe(false);
      expect(mailboxWriteEnabled()).toBe(false);
    } finally {
      resume();
    }
  });

  it("treat an unreadable or invalid file as off", () => {
    writeFileSync(sendingSettingsPath(), "{ nope");
    expect(globalSendEnabled()).toBe(false);
    writeFileSync(sendingSettingsPath(), JSON.stringify({ sendEnabled: "yes" }));
    expect(globalSendEnabled()).toBe(false);
    expect(SendingSettingsSchema.safeParse({ sendEnabled: "yes" }).success).toBe(false);
  });

  it("ignore an environment value other than true or false", () => {
    writeSendingSettings({ sendEnabled: true, mailboxWriteEnabled: false });
    process.env["MIND_SEND_ENABLED"] = "1";
    expect(globalSendEnabled()).toBe(true);
    expect(sendingState().send.locked).toBe(false);
  });
});
