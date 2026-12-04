import { PolicySchema } from "@mind/core";
import { describe, expect, it } from "vitest";
import { PolicyRuntime } from "./policy-limits.js";

const policy = (limits: unknown[]) =>
  PolicySchema.parse({ name: "p", governs: "agent:run", enabled: true, limits });

// All times below are UTC instants evaluated in an explicit "UTC" zone, so
// localParts == UTC wall clock and expectations are exact.
const at = (iso: string) => Date.parse(iso);

describe("schedule limit", () => {
  const bizHours = policy([{ kind: "schedule", timezone: "UTC", deny: [["09:00", "17:00"]] }]);

  it("allows outside the denied window", () => {
    const rt = new PolicyRuntime(() => at("2025-01-15T18:00:00Z"));
    expect(rt.evaluate("p", bizHours, { timezone: "UTC" })).toEqual({ kind: "allow" });
  });

  it("defers inside the window until it ends", () => {
    const now = at("2025-01-15T14:30:00Z");
    const rt = new PolicyRuntime(() => now);
    const v = rt.evaluate("p", bizHours, { now, timezone: "UTC" });
    expect(v).toEqual({
      kind: "defer",
      reason: "schedule: inside denied window",
      retryAfterMs: 2.5 * 3_600_000,
    });
  });

  it("treats the window end as exclusive", () => {
    const now = at("2025-01-15T17:00:00Z");
    const rt = new PolicyRuntime(() => now);
    expect(rt.evaluate("p", bizHours, { now, timezone: "UTC" })).toEqual({ kind: "allow" });
  });

  it("wraps midnight: evening side ends next day", () => {
    const p = policy([{ kind: "schedule", timezone: "UTC", deny: [["22:00", "06:00"]] }]);
    const now = at("2025-01-15T23:00:00Z");
    const rt = new PolicyRuntime(() => now);
    const v = rt.evaluate("p", p, { now, timezone: "UTC" });
    expect(v.kind).toBe("defer");
    if (v.kind === "defer") expect(v.retryAfterMs).toBe(7 * 3_600_000);
  });

  it("wraps midnight: morning side ends same day", () => {
    const p = policy([{ kind: "schedule", timezone: "UTC", deny: [["22:00", "06:00"]] }]);
    const now = at("2025-01-15T05:00:00Z");
    const rt = new PolicyRuntime(() => now);
    const v = rt.evaluate("p", p, { now, timezone: "UTC" });
    expect(v.kind).toBe("defer");
    if (v.kind === "defer") expect(v.retryAfterMs).toBe(3_600_000);
  });

  it("mode deny fails closed instead of deferring", () => {
    const p = policy([
      { kind: "schedule", timezone: "UTC", deny: [["09:00", "17:00"]], mode: "deny" },
    ]);
    const now = at("2025-01-15T12:00:00Z");
    const rt = new PolicyRuntime(() => now);
    expect(rt.evaluate("p", p, { now, timezone: "UTC" })).toEqual({
      kind: "deny",
      reason: "schedule: inside denied window",
    });
  });

  it("honours a non-UTC zone (America/Chicago, UTC-6 in January)", () => {
    const p = policy([{ kind: "schedule", deny: [["09:00", "17:00"]] }]);
    // 20:00Z = 14:00 CST — inside business hours; ends 17:00 CST = 23:00Z.
    const now = at("2025-01-15T20:00:00Z");
    const rt = new PolicyRuntime(() => now);
    const v = rt.evaluate("p", p, { now, timezone: "America/Chicago" });
    expect(v.kind).toBe("defer");
    if (v.kind === "defer") expect(v.retryAfterMs).toBe(3 * 3_600_000);
  });

  it("fails closed on an invalid timezone", () => {
    const p = policy([{ kind: "schedule", timezone: "Bogus/Zone", deny: [["00:00", "23:59"]] }]);
    const now = at("2025-01-15T12:00:00Z");
    const rt = new PolicyRuntime(() => now);
    expect(rt.evaluate("p", p, { now })).toEqual({
      kind: "deny",
      reason: "schedule: invalid timezone",
    });
  });

  it("uses the earliest end when ranges overlap", () => {
    const p = policy([
      {
        kind: "schedule",
        timezone: "UTC",
        deny: [
          ["08:00", "12:00"],
          ["10:00", "18:00"],
        ],
      },
    ]);
    const now = at("2025-01-15T11:00:00Z");
    const rt = new PolicyRuntime(() => now);
    const v = rt.evaluate("p", p, { now, timezone: "UTC" });
    expect(v.kind).toBe("defer");
    if (v.kind === "defer") expect(v.retryAfterMs).toBe(3_600_000); // 12:00, not 18:00
  });
});
