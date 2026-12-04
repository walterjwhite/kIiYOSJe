import { describe, expect, it } from "vitest";
import {
  CAPABILITIES,
  EffectorSchema,
  IRREVERSIBLE_CAPABILITIES,
  impactAutonomyCeiling,
  PolicySchema,
} from "./policies.js";
import { DirectionConfigSchema } from "./schemas.js";

const baseDirection = {
  name: "test",
  scope: { kind: "topic", value: "x" },
  posture: "absorb",
  autonomy: "send",
  standard: "guidance",
};

describe("PolicySchema", () => {
  it("defaults enabled to false and limits to empty", () => {
    const p = PolicySchema.parse({ name: "p", governs: "agent:run" });
    expect(p.enabled).toBe(false);
    expect(p.limits).toEqual([]);
  });

  it("rejects an unknown capability", () => {
    expect(() => PolicySchema.parse({ name: "p", governs: "root:shell" })).toThrow();
  });

  it("accepts every limit shape", () => {
    const p = PolicySchema.parse({
      name: "p",
      governs: "agent:run",
      enabled: true,
      limits: [
        { kind: "rate", per: "hour", max: 20 },
        { kind: "budget", unit: "tokens", per: "day", max: 500_000 },
        { kind: "concurrency", max: 2 },
        { kind: "approvalAbove", metric: "count", value: 3 },
        { kind: "scope", key: "repo", per: "day", max: 5 },
        { kind: "schedule", deny: [["08:00", "18:00"]] },
      ],
    });
    expect(p.limits).toHaveLength(6);
    expect(p.limits[5]).toMatchObject({ kind: "schedule", mode: "defer" });
  });

  it("rejects a schedule range with equal start and end", () => {
    expect(() =>
      PolicySchema.parse({
        name: "p",
        governs: "agent:run",
        limits: [{ kind: "schedule", deny: [["09:00", "09:00"]] }],
      }),
    ).toThrow();
  });

  it("rejects malformed schedule times", () => {
    expect(() =>
      PolicySchema.parse({
        name: "p",
        governs: "agent:run",
        limits: [{ kind: "schedule", deny: [["9am", "17:00"]] }],
      }),
    ).toThrow();
    expect(() =>
      PolicySchema.parse({
        name: "p",
        governs: "agent:run",
        limits: [{ kind: "schedule", deny: [["25:00", "17:00"]] }],
      }),
    ).toThrow();
  });

  it("accepts maxEffort and rejects unknown levels", () => {
    const p = PolicySchema.parse({ name: "p", governs: "agent:run", maxEffort: "medium" });
    expect(p.maxEffort).toBe("medium");
    expect(() =>
      PolicySchema.parse({ name: "p", governs: "agent:run", maxEffort: "extreme" }),
    ).toThrow();
  });

  it("rejects a tier with no conditions", () => {
    expect(() =>
      PolicySchema.parse({
        name: "p",
        governs: "agent:run",
        tiers: [{ after: {}, limits: [] }],
      }),
    ).toThrow();
  });

  it("accepts a tier with AND-combined conditions", () => {
    const p = PolicySchema.parse({
      name: "p",
      governs: "agent:run",
      tiers: [
        {
          after: { approvedActions: 20, overrideRateBelow: 0.05, daysClean: 14 },
          limits: [{ kind: "rate", per: "day", max: 100 }],
        },
      ],
    });
    expect(p.tiers?.[0]?.after.approvedActions).toBe(20);
  });
});

describe("EffectorSchema", () => {
  it("requires at least one step and a governing policy per step", () => {
    expect(() => EffectorSchema.parse({ name: "e", steps: [] })).toThrow();
    const e = EffectorSchema.parse({
      name: "review-request",
      steps: [
        { kind: "modelCall", capability: "agent:run", policy: "agent-run" },
        { kind: "httpRequest", capability: "net:write:github", policy: "github-write" },
      ],
    });
    expect(e.steps).toHaveLength(2);
  });

  it("rejects a step with an unknown capability", () => {
    expect(() =>
      EffectorSchema.parse({
        name: "e",
        steps: [{ kind: "fsRead", capability: "fs:read:root", policy: "p" }],
      }),
    ).toThrow();
  });
});

describe("DirectionConfigSchema impact/effectors", () => {
  it("accepts impact tags and effector bindings", () => {
    const d = DirectionConfigSchema.parse({
      ...baseDirection,
      impact: ["external-comms", "irreversible"],
      effectors: ["review-request"],
      effort: "low",
    });
    expect(d.impact).toEqual(["external-comms", "irreversible"]);
    expect(d.effectors).toEqual(["review-request"]);
    expect(d.effort).toBe("low");
  });

  it("rejects an unknown effort level", () => {
    expect(() => DirectionConfigSchema.parse({ ...baseDirection, effort: "max" })).toThrow();
  });

  it("rejects an unknown impact tag", () => {
    expect(() => DirectionConfigSchema.parse({ ...baseDirection, impact: ["vibes"] })).toThrow();
  });

  it("leaves both fields absent for existing files", () => {
    const d = DirectionConfigSchema.parse(baseDirection);
    expect(d.impact).toBeUndefined();
    expect(d.effectors).toBeUndefined();
  });
});

describe("impactAutonomyCeiling", () => {
  it("caps any tagged direction at draft", () => {
    expect(impactAutonomyCeiling(["financial"])).toBe("draft");
    expect(impactAutonomyCeiling(["irreversible"])).toBe("draft");
  });
  it("is null for untagged directions", () => {
    expect(impactAutonomyCeiling(undefined)).toBeNull();
    expect(impactAutonomyCeiling([])).toBeNull();
  });
});

describe("capability vocabulary", () => {
  it("marks merge-class capabilities irreversible", () => {
    expect(IRREVERSIBLE_CAPABILITIES.has("net:write:github:merge")).toBe(true);
    expect(IRREVERSIBLE_CAPABILITIES.has("net:write:github")).toBe(false);
    expect(CAPABILITIES).toContain("comms:send");
  });
});
