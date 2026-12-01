import { describe, expect, it } from "vitest";
import {
  AGENT_ACTIVITY_TTL_MS,
  type AgentEventRow,
  agentStateFor,
  agentStates,
  parseAgentActivity,
} from "./agent-activity.js";

const NOW = new Date("2026-03-10T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60_000;

const row = (at: string, payload: unknown): AgentEventRow => ({
  at,
  payload: typeof payload === "string" ? payload : JSON.stringify(payload),
});
const ev = (goalId: string, agent: string, phase: string) => ({
  goalId,
  agent,
  phase,
});

describe("parseAgentActivity", () => {
  it("parses a well-formed payload and rejects the rest", () => {
    expect(parseAgentActivity(JSON.stringify(ev("g1", "devin", "started")))).toEqual(
      ev("g1", "devin", "started"),
    );
    expect(parseAgentActivity("not json")).toBeNull();
    expect(parseAgentActivity(JSON.stringify({ goalId: "g1" }))).toBeNull();
    expect(parseAgentActivity(JSON.stringify(ev("g1", "devin", "paused")))).toBeNull();
    expect(parseAgentActivity(JSON.stringify(ev("", "devin", "started")))).toBeNull();
  });
});

describe("agentStates", () => {
  it("reports working only while the newest event is started/heartbeat inside the TTL", () => {
    const states = agentStates(
      [
        row(ago(10 * MIN), ev("g1", "devin", "started")),
        row(ago(2 * MIN), ev("g1", "devin", "heartbeat")),
      ],
      NOW,
    );
    expect(agentStateFor(states, "g1")).toEqual({
      lastAgentAt: ago(2 * MIN),
      activity: { agent: "devin", since: ago(2 * MIN) },
    });
  });

  it("treats finished and failed as not working, even with a fresh earlier heartbeat", () => {
    for (const phase of ["finished", "failed"]) {
      const states = agentStates(
        [
          row(ago(5 * MIN), ev("g1", "devin", "heartbeat")),
          row(ago(MIN), ev("g1", "devin", phase)),
        ],
        NOW,
      );
      expect(agentStateFor(states, "g1")).toEqual({
        lastAgentAt: ago(MIN),
        activity: null,
      });
    }
  });

  it("decays a heartbeat older than the TTL to not working but keeps lastAgentAt", () => {
    const old = ago(AGENT_ACTIVITY_TTL_MS + MIN);
    const states = agentStates([row(old, ev("g1", "devin", "heartbeat"))], NOW);
    expect(agentStateFor(states, "g1")).toEqual({ lastAgentAt: old, activity: null });
  });

  it("a heartbeat exactly at the TTL boundary still counts", () => {
    const edge = ago(AGENT_ACTIVITY_TTL_MS);
    const states = agentStates([row(edge, ev("g1", "devin", "heartbeat"))], NOW);
    expect(agentStateFor(states, "g1").activity).not.toBeNull();
  });

  it("keeps goals separate and ignores malformed rows", () => {
    const states = agentStates(
      [
        row(ago(MIN), ev("g1", "devin", "started")),
        row(ago(2 * MIN), ev("g2", "kiro", "heartbeat")),
        row(ago(3 * MIN), "garbage"),
        row(ago(4 * MIN), { nope: true }),
      ],
      NOW,
    );
    expect(agentStateFor(states, "g1").activity?.agent).toBe("devin");
    expect(agentStateFor(states, "g2").activity?.agent).toBe("kiro");
    expect(agentStateFor(states, "g3")).toEqual({ lastAgentAt: null, activity: null });
  });
});
