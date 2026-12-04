import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_TIME_SETTINGS,
  operatorTimeZone,
  timeSettings,
  TimeSettingsSchema,
  writeTimeSettings,
} from "./time-settings.js";

const saved = process.env["MIND_CONFIG_DIR"];
beforeEach(() => {
  process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-time-settings-"));
});
afterEach(() => {
  if (saved === undefined) delete process.env["MIND_CONFIG_DIR"];
  else process.env["MIND_CONFIG_DIR"] = saved;
});

describe("time settings", () => {
  it("defaults to system local (null timezone)", () => {
    expect(timeSettings()).toEqual(DEFAULT_TIME_SETTINGS);
    expect(timeSettings().timezone).toBeNull();
    expect(operatorTimeZone()).toBeUndefined();
  });

  it("round-trips an IANA timezone", () => {
    writeTimeSettings({ timezone: "America/Chicago" });
    expect(timeSettings().timezone).toBe("America/Chicago");
    expect(operatorTimeZone()).toBe("America/Chicago");
  });

  it("rejects a non-IANA timezone on write validation", () => {
    expect(TimeSettingsSchema.safeParse({ timezone: "Not/AZone" }).success).toBe(false);
    expect(TimeSettingsSchema.safeParse({ timezone: "America/Chicago" }).success).toBe(true);
    expect(TimeSettingsSchema.safeParse({ timezone: null }).success).toBe(true);
  });

  it("degrades an invalid stored value to system local", () => {
    writeTimeSettings({ timezone: "America/Chicago" });
    // Hand-corrupt the file: readSettingsFile falls back to defaults on parse failure.
    writeFileSync(
      join(process.env["MIND_CONFIG_DIR"] as string, "time.yml"),
      "timezone: Bogus/Zone\n",
    );
    expect(timeSettings().timezone).toBeNull();
    expect(operatorTimeZone()).toBeUndefined();
  });
});
