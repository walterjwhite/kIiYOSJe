/**
 * Agent activity on a Goal. Pure: no I/O, no clock of its own.
 * See `.kiro/specs/focus-and-triage` requirement 5b and issue #68.
 *
 * Agents report through `POST /events/agent-activity`, which appends an
 * `agent.goal_activity` event. This module reads those rows back: the newest
 * event decides whether an agent is working the goal right now, and every
 * event counts as activity for staleness. Display data only — it never
 * implies permission to send, approve, or act.
 */

/** Events kind agents write through POST /events/agent-activity. */
export const AGENT_ACTIVITY_KIND = "agent.goal_activity";

/**
 * How long a `started`/`heartbeat` report stays fresh. Agents running longer
 * than this should heartbeat (about every 15 minutes); a missed heartbeat
 * decays to "not working" so a dead agent cannot pin a goal forever.
 */
export const AGENT_ACTIVITY_TTL_MS = 60 * 60 * 1000;

export const AGENT_PHASES = ["started", "heartbeat", "finished", "failed"] as const;
export type AgentPhase = (typeof AGENT_PHASES)[number];

export interface AgentActivityPayload {
  readonly goalId: string;
  readonly agent: string;
  readonly phase: AgentPhase;
}

/** What GET /goals reports per goal while an agent is working it. */
export interface AgentActivity {
  readonly agent: string;
  /** `at` of the newest started/heartbeat event — when the agent last reported. */
  readonly since: string;
}

export interface AgentEventRow {
  readonly at: string;
  readonly payload: string;
}

/** Per-goal agent state derived from `agent.goal_activity` rows. */
export interface GoalAgentState {
  /** `at` of the goal's newest agent event of any phase, or null. */
  readonly lastAgentAt: string | null;
  /** Non-null only while the newest event is started/heartbeat inside the TTL. */
  readonly activity: AgentActivity | null;
}

const EMPTY: GoalAgentState = { lastAgentAt: null, activity: null };

/** Parses one event payload. Malformed rows are ignored, never thrown. */
export function parseAgentActivity(payload: string): AgentActivityPayload | null {
  try {
    const p = JSON.parse(payload) as Record<string, unknown>;
    if (
      typeof p["goalId"] === "string" &&
      p["goalId"] !== "" &&
      typeof p["agent"] === "string" &&
      p["agent"] !== "" &&
      typeof p["phase"] === "string" &&
      (AGENT_PHASES as readonly string[]).includes(p["phase"])
    ) {
      return { goalId: p["goalId"], agent: p["agent"], phase: p["phase"] as AgentPhase };
    }
  } catch {
    // not JSON
  }
  return null;
}

/**
 * Agent state per goal from `agent.goal_activity` rows (any order). The
 * newest event decides "working": only `started`/`heartbeat` inside the TTL
 * count, so `finished`, `failed`, and stale heartbeats all read as idle.
 */
export function agentStates(
  rows: readonly AgentEventRow[],
  now: Date,
): Map<string, GoalAgentState> {
  const newest = new Map<string, { at: string; agent: string; phase: AgentPhase }>();
  for (const row of rows) {
    const p = parseAgentActivity(row.payload);
    if (!p) continue;
    const cur = newest.get(p.goalId);
    if (!cur || row.at > cur.at) newest.set(p.goalId, { at: row.at, ...p });
  }

  const out = new Map<string, GoalAgentState>();
  const cutoff = now.getTime() - AGENT_ACTIVITY_TTL_MS;
  for (const [goalId, e] of newest) {
    const fresh = Date.parse(e.at) >= cutoff;
    const working = fresh && (e.phase === "started" || e.phase === "heartbeat");
    out.set(goalId, {
      lastAgentAt: e.at,
      activity: working ? { agent: e.agent, since: e.at } : null,
    });
  }
  return out;
}

/** One goal's agent state, or the empty state when it has no agent events. */
export function agentStateFor(
  states: ReadonlyMap<string, GoalAgentState>,
  goalId: string,
): GoalAgentState {
  return states.get(goalId) ?? EMPTY;
}
