/**
 * /goals — the Goal focus set.
 *
 * GET    /goals              every open Goal with whether it is in focus, why a Later
 *                            Goal deserves a look, and whether it is stale
 * POST   /goals/:id/focus    put a Goal in focus (409 when the set is full)
 * DELETE /goals/:id/focus    move a Goal to Later
 * POST   /goals/:id/prune    answer "still want this?": keep, later, or drop
 *
 * A Goal is a Thought in the `goal` state. The rules are pure and live in
 * `@mind/core` focus.ts; this file only reads and writes. Nothing here notifies.
 */

import { and, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import { events, focusSettings, newId, signals, thoughts } from "@mind/core";
import {
  canFocus,
  isStale,
  lastActivityAt,
  resurfaceReasons,
  type Db,
  type GoalFacts,
} from "@mind/core";

const PruneSchema = z.object({ choice: z.enum(["keep", "later", "drop"]) });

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

function facts(db: Db): { rows: (typeof thoughts.$inferSelect)[]; facts: GoalFacts[] } {
  const rows = db.select().from(thoughts).where(eq(thoughts.state, "goal")).all();
  const last = lastSignals(
    db,
    rows.map((r) => r.id),
  );
  return {
    rows,
    facts: rows.map((r) => ({
      id: r.id,
      focusedAt: r.focusedAt,
      updatedAt: r.updatedAt,
      reviewAt: r.reviewAt,
      escalateBy: r.escalateBy,
      lastSignalAt: last.get(r.id) ?? null,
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
    const { rows, facts: gf } = facts(db);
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
      // Dropping closes the goal. Its linked signals stay where they are.
      db.update(thoughts)
        .set({ state: "closed", focusedAt: null, updatedAt: now })
        .where(eq(thoughts.id, id))
        .run();
    }
    record(db, "goal.pruned", { goalId: id, choice });
    return c.json({ ok: true });
  });

  return app;
}
