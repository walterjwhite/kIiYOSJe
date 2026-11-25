import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DecisionSettingsSchema,
  decisionSettings,
  decisionSettingsPath,
  effectiveConfidenceMin,
  writeDecisionSettings,
} from "./decision-settings.js";

const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const key of ["MIND_CONFIG_DIR", "MIND_DATA_DIR"]) {
    saved[key] = process.env[key];
    process.env[key] = mkdtempSync(join(tmpdir(), "mind-decision-"));
  }
});
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("decision settings", () => {
  it("defaults to a 0.05 confidence margin", () => {
    expect(decisionSettings()).toEqual({ confidenceMargin: 0.05, injectionModelCheck: true });
  });

  it("saves and reads back, and falls back to the default for a bad file", () => {
    writeDecisionSettings({ confidenceMargin: 0.1, injectionModelCheck: true });
    expect(decisionSettings().confidenceMargin).toBe(0.1);
    writeFileSync(decisionSettingsPath(), JSON.stringify({ confidenceMargin: 0.9 }));
    expect(decisionSettings().confidenceMargin).toBe(0.05);
  });

  it("allows 0 to 0.2", () => {
    const ok = (v: unknown) => DecisionSettingsSchema.safeParse({ confidenceMargin: v }).success;
    expect(ok(0)).toBe(true);
    expect(ok(0.2)).toBe(true);
    expect(ok(-0.01)).toBe(false);
    expect(ok(0.21)).toBe(false);
  });
});

describe("effectiveConfidenceMin", () => {
  it("adds the margin to a Direction's threshold", () => {
    expect(
      effectiveConfidenceMin(0.7, { confidenceMargin: 0.05, injectionModelCheck: true }),
    ).toBeCloseTo(0.75);
    expect(effectiveConfidenceMin(0.7, { confidenceMargin: 0, injectionModelCheck: true })).toBe(
      0.7,
    );
  });

  it("never asks for more than full confidence", () => {
    expect(
      effectiveConfidenceMin(0.98, { confidenceMargin: 0.05, injectionModelCheck: true }),
    ).toBe(1);
  });
});
