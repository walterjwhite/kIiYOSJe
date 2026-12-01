/**
 * /goals — the Goal focus set.
 *
 * GET    /goals              every open Goal with whether it is in focus, why a Later
 *                            Goal deserves a look, and whether it is stale
 * POST   /goals/:id/focus    put a Goal in focus (409 when the set is full)
 * DELETE /goals/:id/focus    move a Goal to Later
 * POST   /goals/:id/prune    answer "still want this?": keep, later, or drop
 * POST   /goals/:id/done     the operator finished it: close it, and say where its
 *                            waiting signals are marked handled, and where its open
 *                            sub-goals go
 * DELETE /goals/:id          a goal made by mistake: delete it and its sub-goals; its
 *                            signals are unlinked, not deleted
 *
 * A Goal is a Thought in the `goal` state. The rules are pure and live in
 * `@mind/core` focus.ts; this file only reads and writes. Nothing here notifies.
 */

import { zValidator } from "@hono/zod-validator";
import {
  AGENT_ACTIVITY_KIND,
  actions,
  agentStateFor,
  agentStates,
  canFocus,
  type Db,
  events,
  focusSettings,
  type GoalAgentState,
  type GoalFacts,
  isStale,
  lastActivityAt,
  newId,
  resurfaceReasons,
  signals,
  thoughts,
  timeBlocks,
} from "@mind/core";
import { acknowledgeSignal } from "@mind/pipeline";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { buildQueue } from "./queue.js";

const PruneSchema = z.object({ choice: z.enum(["keep", "later", "drop"]) });
const DoneSchema = z.object({
  /** Open sub-goals at every level below: done as well, or moved up one level. */
  subGoals: z.enum(["done", "parent"]).default("parent"),
});

/** Newest linked signal per Goal, by receipt time. */
function lastSignals(db: Db, goalIds: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (goalIds.length === 0) return out;
  const rows = db
    .select({ id: signals.thoughtId, at: sql<string>`max(${signals.receivedAt})` })
    .from(signals)
    .where(inArray(signals.thoughtId, goalIds))
    .groupBy(signals.thoughtId)
    .all();
  for (const r of rows) if (r.id) out.set(r.id, r.at);
  return out;
}

function facts(db: Db): {
  rows: (typeof thoughts.$inferSelect)[];
  facts: GoalFacts[];
  agent: Map<string, GoalAgentState>;
} {
  const rows = db.select().from(thoughts).where(eq(thoughts.state, "goal")).all();
  const last = lastSignals(
    db,
    rows.map((r) => r.id),
  );
  const agent = agentStates(
    db
      .select({ at: events.at, payload: events.payload })
      .from(events)
      .where(eq(events.kind, AGENT_ACTIVITY_KIND))
      .all(),
    new Date(),
  );
  return {
    rows,
    agent,
    facts: rows.map((r) => ({
      id: r.id,
      focusedAt: r.focusedAt,
      updatedAt: r.updatedAt,
      reviewAt: r.reviewAt,
      escalateBy: r.escalateBy,
      lastSignalAt: last.get(r.id) ?? null,
      lastAgentAt: agentStateFor(agent, r.id).lastAgentAt,
    })),
  };
}

function record(db: Db, kind: string, payload: Record<string, unknown>): void {
  db.insert(events)
    .values({ id: newId(), actor: "user", kind, payload: JSON.stringify(payload) })
    .run();
}

export function goalsRouter(db: Db) {
  const app = new Hono();

  app.get("/", (c) => {
    const settings = focusSettings();
    const now = new Date();
    const { rows, facts: gf, agent } = facts(db);
    const byId = new Map(gf.map((f) => [f.id, f]));
    return c.json(
      rows.map((r) => {
        const f = byId.get(r.id) as GoalFacts;
        const focused = r.focusedAt !== null;
        return {
          id: r.id,
          title: r.title,
          body: r.body,
          nextAction: r.nextAction,
          reviewAt: r.reviewAt,
          escalateBy: r.escalateBy,
          parentId: r.parentId,
          focused,
          // Only a Goal outside focus needs a reason to come back.
          resurfaced: focused ? [] : resurfaceReasons(f, now, settings.deadlineDays),
          stale: isStale(f, now, settings.staleDays),
          lastActivityAt: lastActivityAt(f),
          // Non-null only while the newest agent event is a fresh
          // started/heartbeat — the Queue's "Agent working" chip.
          agentActivity: agentStateFor(agent, r.id).activity,
        };
      }),
    );
  });

  app.post("/:id/focus", (c) => {
    const { id } = c.req.param();
    const { rows, facts: gf } = facts(db);
    const goal = rows.find((r) => r.id === id);
    if (!goal) return c.json({ error: "No such goal" }, 404);

    const settings = focusSettings();
    const check = canFocus(gf, id, settings.limit);
    if (!check.ok) {
      return c.json(
        {
          error: `Focus is full (${settings.limit}). Move one to Later first.`,
          limit: settings.limit,
          focused: rows
            .filter((r) => check.focused.includes(r.id))
            .map((r) => ({ id: r.id, title: r.title })),
        },
        409,
      );
    }

    const now = new Date().toISOString();
    db.update(thoughts)
      .set({ focusedAt: goal.focusedAt ?? now, updatedAt: now })
      .where(eq(thoughts.id, id))
      .run();
    record(db, "goal.focused", { goalId: id });
    return c.json({ ok: true });
  });

  app.delete("/:id/focus", (c) => {
    const { id } = c.req.param();
    const goal = db
      .select()
      .from(thoughts)
      .where(and(eq(thoughts.id, id), eq(thoughts.state, "goal")))
      .get();
    if (!goal) return c.json({ error: "No such goal" }, 404);
    db.update(thoughts)
      .set({ focusedAt: null, updatedAt: new Date().toISOString() })
      .where(eq(thoughts.id, id))
      .run();
    record(db, "goal.unfocused", { goalId: id });
    return c.json({ ok: true });
  });

  app.post("/:id/prune", zValidator("json", PruneSchema), (c) => {
    const { id } = c.req.param();
    const { choice } = c.req.valid("json");
    const goal = db
      .select()
      .from(thoughts)
      .where(and(eq(thoughts.id, id), eq(thoughts.state, "goal")))
      .get();
    if (!goal) return c.json({ error: "No such goal" }, 404);

    const now = new Date().toISOString();
    if (choice === "keep") {
      db.update(thoughts).set({ updatedAt: now }).where(eq(thoughts.id, id)).run();
    } else if (choice === "later") {
      db.update(thoughts).set({ focusedAt: null, updatedAt: now }).where(eq(thoughts.id, id)).run();
    } else {
      // Dropping closes the goal. Its linked signals stay where they are,
      // and its planned time blocks go with it (spec: time-blocks).
      db.delete(timeBlocks).where(eq(timeBlocks.thoughtId, id)).run();
      db.update(thoughts)
        .set({ state: "closed", focusedAt: null, updatedAt: now })
        .where(eq(thoughts.id, id))
        .run();
    }
    record(db, "goal.pruned", { goalId: id, choice });
    return c.json({ ok: true });
  });

  app.post("/:id/done", zValidator("json", DoneSchema), (c) => {
    const { id } = c.req.param();
    const choice = c.req.valid("json");
    const goal = db
      .select()
      .from(thoughts)
      .where(and(eq(thoughts.id, id), eq(thoughts.state, "goal")))
      .get();
    if (!goal) return c.json({ error: "No such goal" }, 404);

    const now = new Date().toISOString();
    const open = db.select().from(thoughts).where(eq(thoughts.state, "goal")).all();
    const children = (parent: string) => open.filter((g) => g.parentId === parent);
    // Every open goal below this one, for "done as well". A cycle cannot loop.
    const below: string[] = [];
    for (let queue = children(id).map((g) => g.id); queue.length > 0; ) {
      const next = queue.shift() as string;
      if (next === id || below.includes(next)) continue;
      below.push(next);
      queue.push(...children(next).map((g) => g.id));
    }
    const closing = choice.subGoals === "done" ? [id, ...below] : [id];

    // Waiting signals are the Queue's: linked records that are already handled
    // stay with the closed goal as its history.
    const waiting = buildQueue(db)
      .filter((i) => i.goalId !== null && closing.includes(i.goalId))
      .map((i) => i.signalId);
    // Each acknowledgement is its own transaction (it also dismisses proposed
    // replies), so it runs before the close. The signals keep their link to the
    // closed goal as its history.
    for (const signalId of waiting) acknowledgeSignal(db, signalId, "user", { goalId: id });

    db.transaction((tx) => {
      if (choice.subGoals === "parent") {
        tx.update(thoughts)
          .set({ parentId: goal.parentId, updatedAt: now })
          .where(and(eq(thoughts.parentId, id), eq(thoughts.state, "goal")))
          .run();
      }
      tx.update(thoughts)
        .set({ state: "closed", focusedAt: null, updatedAt: now })
        .where(inArray(thoughts.id, closing))
        .run();
      // Planned time blocks belong to open goals only; they never write back.
      tx.delete(timeBlocks).where(inArray(timeBlocks.thoughtId, closing)).run();
    });
    record(db, "goal.done", {
      goalId: id,
      subGoals: choice.subGoals,
      closed: closing.length,
      signalsHandled: waiting.length,
    });
    return c.json({ ok: true, closed: closing.length });
  });

  // A goal made by mistake. Everything below it goes too (sub-goals at every
  // level, whatever their state, and their charters). Linked signals are not
  // deleted: they are unlinked and are back in the Queue as unlinked messages.
  // Counts and ids go in the audit event, never the titles.
  app.delete("/:id", (c) => {
    const { id } = c.req.param();
    const goal = db
      .select()
      .from(thoughts)
      .where(and(eq(thoughts.id, id), eq(thoughts.state, "goal")))
      .get();
    if (!goal) return c.json({ error: "No such goal" }, 404);

    const all = db.select({ id: thoughts.id, parentId: thoughts.parentId }).from(thoughts).all();
    const doomed = [id];
    for (let i = 0; i < doomed.length; i += 1) {
      for (const t of all) {
        if (t.parentId === doomed[i] && !doomed.includes(t.id)) doomed.push(t.id);
      }
    }

    const unlinked = db.transaction((tx) => {
      const linked = tx
        .update(signals)
        .set({ thoughtId: null })
        .where(inArray(signals.thoughtId, doomed))
        .run().changes;
      tx.update(actions).set({ thoughtId: null }).where(inArray(actions.thoughtId, doomed)).run();
      // One statement, so a parent and its children go together; charters cascade.
      tx.delete(thoughts).where(inArray(thoughts.id, doomed)).run();
      return linked;
    });

    record(db, "goal.deleted", { goalId: id, deleted: doomed.length, signalsUnlinked: unlinked });
    return c.json({ ok: true, deleted: doomed.length, signalsUnlinked: unlinked });
  });

  return app;
}
