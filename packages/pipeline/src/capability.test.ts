import type { Capability, Effector, Policy } from "@mind/core";
import { describe, expect, it } from "vitest";
import { checkCapability } from "./capability.js";
import { PolicyRuntime } from "./policy-limits.js";
import type { PolicyStore } from "./policy-store.js";

const T0 = 1_700_000_000_000;

function policy(over: Partial<Policy> = {}): Policy {
  return {
    name: "p",
    governs: "agent:run",
    enabled: true,
    limits: [],
    ...over,
  };
}

function store(
  policies: Record<string, Policy>,
  effectors: Record<string, Effector> = {},
): PolicyStore {
  return {
    policies: new Map(Object.entries(policies)),
    effectors: new Map(Object.entries(effectors)),
    problems: [],
  };
}

function runtimeAt(now: number): PolicyRuntime {
  return new PolicyRuntime(() => now);
}

const agentRun = (over: Partial<Parameters<typeof checkCapability>[0]> = {}) => ({
  capability: "agent:run" as Capability,
  policy: "agent-run",
  ...over,
});

describe("checkCapability — policy resolution", () => {
  it("denies a non-comms capability with no governing policy", () => {
    const v = checkCapability({ capability: "agent:run" }, store({}), runtimeAt(T0));
    expect(v).toMatchObject({ decision: "deny", layer: "policy" });
  });

  it("allows comms:send with no policy — existing gates apply unchanged", () => {
    const v = checkCapability({ capability: "comms:send" }, store({}), runtimeAt(T0));
    expect(v.decision).toBe("allow");
  });

  it("denies when the named policy file does not exist", () => {
    const v = checkCapability(agentRun(), store({}), runtimeAt(T0));
    expect(v).toMatchObject({ decision: "deny", layer: "policy" });
    expect(v.reason).toContain("not found");
  });

  it("denies when the policy governs a different capability", () => {
    const s = store({ "agent-run": policy({ governs: "comms:send" }) });
    const v = checkCapability(agentRun(), s, runtimeAt(T0));
    expect(v.decision).toBe("deny");
    expect(v.reason).toContain("governs comms:send");
  });

  it("denies a disabled policy — new authority is opt-in", () => {
    const s = store({ "agent-run": policy({ enabled: false }) });
    const v = checkCapability(agentRun(), s, runtimeAt(T0));
    expect(v).toMatchObject({ decision: "deny", layer: "policy" });
    expect(v.reason).toContain("disabled");
  });

  it("allows an enabled policy within limits", () => {
    const s = store({ "agent-run": policy() });
    const v = checkCapability(agentRun(), s, runtimeAt(T0));
    expect(v).toMatchObject({ decision: "allow", layer: "policy", policyId: "agent-run" });
  });
});

describe("checkCapability — direction layer (tighten-only)", () => {
  it("denies irreversible capabilities under an irreversible impact tag", () => {
    const s = store({ "gh-merge": policy({ governs: "net:write:github:merge" }) });
    const v = checkCapability(
      {
        capability: "net:write:github:merge",
        policy: "gh-merge",
        direction: { impact: ["irreversible"], autonomy: "send" },
      },
      s,
      runtimeAt(T0),
    );
    expect(v).toMatchObject({ decision: "deny", layer: "direction" });
    expect(v.reason).toContain("irreversible");
  });

  it("does not block reversible capabilities under the same tag", () => {
    const s = store({ "gh-write": policy({ governs: "net:write:github" }) });
    const v = checkCapability(
      {
        capability: "net:write:github",
        policy: "gh-write",
        direction: { impact: ["irreversible"], autonomy: "send" },
      },
      s,
      runtimeAt(T0),
    );
    // impact still clamps autonomy to draft → needs approval, but not a deny
    expect(v.decision).toBe("needs-approval");
    expect(v.layer).toBe("direction");
  });

  it("observe autonomy denies before any policy lookup", () => {
    const v = checkCapability(
      agentRun({ direction: { autonomy: "observe" } }),
      store({}),
      runtimeAt(T0),
    );
    expect(v).toMatchObject({ decision: "deny", layer: "direction" });
  });

  it("draft autonomy proposes instead of executing", () => {
    const s = store({ "agent-run": policy() });
    const v = checkCapability(agentRun({ direction: { autonomy: "draft" } }), s, runtimeAt(T0));
    expect(v).toMatchObject({ decision: "needs-approval", layer: "direction" });
  });

  it("an impact tag clamps send autonomy to a proposal", () => {
    const s = store({ "agent-run": policy() });
    const v = checkCapability(
      agentRun({ direction: { autonomy: "send", impact: ["financial"] } }),
      s,
      runtimeAt(T0),
    );
    expect(v).toMatchObject({ decision: "needs-approval", layer: "direction" });
    expect(v.reason).toContain("clamped");
  });

  it("a disabled policy still denies under send autonomy — policy layer independent", () => {
    const s = store({ "agent-run": policy({ enabled: false }) });
    const v = checkCapability(agentRun({ direction: { autonomy: "send" } }), s, runtimeAt(T0));
    expect(v.decision).toBe("deny");
    expect(v.layer).toBe("policy");
  });
});

describe("PolicyRuntime limits", () => {
  it("rate limit defers until the window frees a slot", () => {
    const rt = runtimeAt(T0);
    const p = policy({ limits: [{ kind: "rate", per: "hour", max: 2 }] });
    rt.commit("agent-run", { now: T0 });
    rt.commit("agent-run", { now: T0 + 1_000 });
    const v = rt.evaluate("agent-run", p, { now: T0 + 2_000 });
    expect(v.kind).toBe("defer");
    if (v.kind === "defer") expect(v.retryAfterMs).toBeGreaterThan(0);
    const later = rt.evaluate("agent-run", p, { now: T0 + 3_600_000 + 1 });
    expect(later.kind).toBe("allow");
  });

  it("budget limit counts committed units and defers on overflow", () => {
    const rt = runtimeAt(T0);
    const p = policy({ limits: [{ kind: "budget", unit: "tokens", per: "day", max: 100 }] });
    rt.commit("agent-run", { now: T0, budgetUnits: { tokens: 80 } });
    const v = rt.evaluate("agent-run", p, { now: T0 + 1, budgetUnits: { tokens: 30 } });
    expect(v.kind).toBe("defer");
    const ok = rt.evaluate("agent-run", p, { now: T0 + 1, budgetUnits: { tokens: 20 } });
    expect(ok.kind).toBe("allow");
  });

  it("concurrency defers while in-flight and allows after end", () => {
    const rt = runtimeAt(T0);
    const p = policy({ limits: [{ kind: "concurrency", max: 1 }] });
    rt.begin("agent-run");
    expect(rt.evaluate("agent-run", p, { now: T0 }).kind).toBe("defer");
    rt.end("agent-run");
    expect(rt.evaluate("agent-run", p, { now: T0 }).kind).toBe("allow");
  });

  it("approvalAbove forces needs-approval on size", () => {
    const rt = runtimeAt(T0);
    const p = policy({ limits: [{ kind: "approvalAbove", metric: "count", value: 2 }] });
    expect(rt.evaluate("agent-run", p, { now: T0, actionSize: 2 }).kind).toBe("allow");
    expect(rt.evaluate("agent-run", p, { now: T0, actionSize: 3 }).kind).toBe("needs-approval");
  });

  it("scope caps per target and denies when the target is unknown", () => {
    const rt = runtimeAt(T0);
    const p = policy({ limits: [{ kind: "scope", key: "repo", per: "day", max: 1 }] });
    expect(rt.evaluate("agent-run", p, { now: T0 }).kind).toBe("deny");
    rt.commit("agent-run", { now: T0, scopeValues: { repo: "a/repo" } });
    const other = rt.evaluate("agent-run", p, { now: T0 + 1, scopeValues: { repo: "b/repo" } });
    expect(other.kind).toBe("allow");
    const same = rt.evaluate("agent-run", p, { now: T0 + 1, scopeValues: { repo: "a/repo" } });
    expect(same.kind).toBe("defer");
  });
});

describe("trust tiers", () => {
  const tiered = policy({
    limits: [{ kind: "rate", per: "day", max: 1 }],
    tiers: [
      { after: { approvedActions: 10 }, limits: [{ kind: "rate", per: "day", max: 5 }] },
      { after: { approvedActions: 50 }, limits: [{ kind: "rate", per: "day", max: 50 }] },
    ],
  });

  it("uses base limits until tier conditions are met", () => {
    const rt = runtimeAt(T0);
    expect(rt.effectiveLimits("agent-run", tiered).length).toBe(1);
    expect(rt.effectiveLimits("agent-run", tiered, { approvedActions: 10 })[0]).toMatchObject({
      max: 5,
    });
    expect(rt.effectiveLimits("agent-run", tiered, { approvedActions: 50 })[0]).toMatchObject({
      max: 50,
    });
  });

  it("demotion suppresses the current tier until reset", () => {
    const rt = runtimeAt(T0);
    const stats = { approvedActions: 50 };
    rt.demote("agent-run", tiered, stats);
    // floor = index 1 → only base limits remain
    expect(rt.effectiveLimits("agent-run", tiered, stats)).toEqual(tiered.limits);
    rt.resetDemotion("agent-run");
    expect(rt.effectiveLimits("agent-run", tiered, stats)[0]).toMatchObject({ max: 50 });
  });

  it("missing stats never satisfy a tier — fail to base limits", () => {
    const rt = runtimeAt(T0);
    expect(rt.effectiveLimits("agent-run", tiered, undefined)).toEqual(tiered.limits);
  });
});
