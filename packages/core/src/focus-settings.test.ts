import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DigestPreferencesSchema,
  FocusSettingsSchema,
  TriageSettingsSchema,
  digestPreferences,
  focusSettings,
  triageSettings,
  writeDigestPreferences,
  writeFocusSettings,
  writeTriageSettings,
} from "./focus-settings.js";

const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const key of ["MIND_CONFIG_DIR", "MIND_DATA_DIR"]) {
    saved[key] = process.env[key];
    process.env[key] = mkdtempSync(join(tmpdir(), "mind-focus-settings-"));
  }
});
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("focus settings", () => {
  it("default to a focus set of 3, stale after 30 days, deadline window of 3 days", () => {
    expect(focusSettings()).toEqual({
      limit: 3,
      staleDays: 30,
      deadlineDays: 3,
      interruptions: "breaks",
      breakThroughMinutes: 30,
    });
  });

  it("accept the three interruption choices and a break-through window of 0 to 240 minutes", () => {
    const ok = (o: Record<string, unknown>) => FocusSettingsSchema.safeParse(o).success;
    expect(ok({ interruptions: "never" })).toBe(true);
    expect(ok({ interruptions: "immediately" })).toBe(true);
    expect(ok({ interruptions: "sometimes" })).toBe(false);
    expect(ok({ breakThroughMinutes: 0 })).toBe(true);
    expect(ok({ breakThroughMinutes: 241 })).toBe(false);
  });

  it("save, read back, and fill defaults for missing fields", () => {
    writeFocusSettings({
      limit: 5,
      staleDays: 60,
      deadlineDays: 7,
      interruptions: "breaks",
      breakThroughMinutes: 30,
    });
    expect(focusSettings().limit).toBe(5);
    writeFileSync(join(process.env["MIND_CONFIG_DIR"] ?? "", "focus.json"), '{"limit": 4}');
    expect(focusSettings()).toMatchObject({ limit: 4, staleDays: 30, deadlineDays: 3 });
  });

  it("fall back to the defaults for a broken file or out-of-range values", () => {
    writeFileSync(join(process.env["MIND_CONFIG_DIR"] ?? "", "focus.json"), "{ nope");
    expect(focusSettings().limit).toBe(3);
    writeFileSync(join(process.env["MIND_CONFIG_DIR"] ?? "", "focus.json"), '{"limit": 99}');
    expect(focusSettings().limit).toBe(3);
  });

  it("reject a limit below 1 or above 20", () => {
    expect(FocusSettingsSchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(FocusSettingsSchema.safeParse({ limit: 21 }).success).toBe(false);
    expect(FocusSettingsSchema.safeParse({ limit: 1 }).success).toBe(true);
  });
});

describe("triage settings", () => {
  it("default to filing on at 0.85 confidence", () => {
    expect(triageSettings()).toEqual({ filingEnabled: true, filingConfidence: 0.85 });
  });
  it("save, and reject a confidence below 0.5", () => {
    writeTriageSettings({ filingEnabled: false, filingConfidence: 0.9 });
    expect(triageSettings()).toEqual({ filingEnabled: false, filingConfidence: 0.9 });
    expect(TriageSettingsSchema.safeParse({ filingConfidence: 0.4 }).success).toBe(false);
  });
});

describe("digest preferences", () => {
  it("default to empty lists", () => {
    expect(digestPreferences()).toEqual({ interests: [], mute: [] });
  });
  it("save the operator's words and phrases", () => {
    writeDigestPreferences({ interests: ["kubernetes", "release notes"], mute: ["webinar"] });
    expect(digestPreferences().interests).toEqual(["kubernetes", "release notes"]);
  });
  it("reject a one-character phrase and more than 100 entries", () => {
    expect(DigestPreferencesSchema.safeParse({ interests: ["a"] }).success).toBe(false);
    expect(
      DigestPreferencesSchema.safeParse({ mute: Array.from({ length: 101 }, (_, i) => `word${i}`) })
        .success,
    ).toBe(false);
  });
});
