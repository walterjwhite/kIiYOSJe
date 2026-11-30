import { zValidator } from "@hono/zod-validator";
import type { Db } from "@mind/core";
import {
  CreateThoughtRequestSchema,
  CreateTimeBlockRequestSchema,
  events,
  newId,
  ThoughtStateSchema,
  thoughts,
  timeBlocks,
  UpdateThoughtRequestSchema,
} from "@mind/core";
import { eq } from "drizzle-orm";
import { Hono } from "hono";

export function thoughtsRouter(db: Db) {
  const app = new Hono();

  // GET /thoughts?state=
  app.get("/", (c) => {
    const state = c.req.query("state");
    let rows: (typeof thoughts.$inferSelect)[];
    if (state) {
      ThoughtStateSchema.parse(state);
      rows = db.select().from(thoughts).where(eq(thoughts.state, state)).all();
    } else {
      rows = db.select().from(thoughts).all();
    }
    return c.json(rows);
  });

  // POST /thoughts
  app.post("/", zValidator("json", CreateThoughtRequestSchema), (c) => {
    const body = c.req.valid("json");
    if (body.parentId) {
      const parent = db.select().from(thoughts).where(eq(thoughts.id, body.parentId)).get();
      if (!parent || parent.state !== "goal") {
        return c.json({ error: "parentId must be an existing goal" }, 400);
      }
    }
    const id = newId();
    db.insert(thoughts)
      .values({
        id,
        title: body.title,
        body: body.body,
        directionId: body.directionId,
        parentId: body.parentId ?? null,
        state: body.state ?? "seedling",
      })
      .run();

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "thought.created",
        payload: JSON.stringify({
          thoughtId: id,
          state: body.state ?? "seedling",
          parentId: body.parentId ?? null,
        }),
      })
      .run();

    return c.json({ id }, 201);
  });

  // PATCH /thoughts/:id
  app.patch("/:id", zValidator("json", UpdateThoughtRequestSchema), (c) => {
    const { id } = c.req.param();
    const body = c.req.valid("json");
    const now = new Date().toISOString();

    const existing = db.select().from(thoughts).where(eq(thoughts.id, id)).get();

    if (!existing) return c.json({ error: "Not found" }, 404);

    if (body.parentId) {
      const parent = db.select().from(thoughts).where(eq(thoughts.id, body.parentId)).get();
      if (!parent || parent.state !== "goal") {
        return c.json({ error: "parentId must be an existing goal" }, 400);
      }
      // Walk up from the new parent; reaching this goal means a cycle.
      const seen = new Set<string>();
      let cursor: string | null = body.parentId;
      while (cursor && !seen.has(cursor)) {
        if (cursor === id) return c.json({ error: "a goal cannot sit under itself" }, 400);
        seen.add(cursor);
        cursor = db.select().from(thoughts).where(eq(thoughts.id, cursor)).get()?.parentId ?? null;
      }
    }

    // A goal leaving the goal state takes its planned time with it: blocks
    // belong to open goals only (the /goals close paths do the same).
    if (existing.state === "goal" && body.state !== undefined && body.state !== "goal") {
      db.delete(timeBlocks).where(eq(timeBlocks.thoughtId, id)).run();
    }

    db.update(thoughts)
      .set({
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.body !== undefined ? { body: body.body } : {}),
        ...(body.parentId !== undefined ? { parentId: body.parentId } : {}),
        ...(body.state !== undefined ? { state: body.state } : {}),
        ...(body.nextAction !== undefined ? { nextAction: body.nextAction } : {}),
        ...(body.reviewAt !== undefined ? { reviewAt: body.reviewAt } : {}),
        ...(body.escalateBy !== undefined ? { escalateBy: body.escalateBy } : {}),
        updatedAt: now,
      })
      .where(eq(thoughts.id, id))
      .run();

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "thought.updated",
        // The description is the operator's own text: the audit row says it
        // changed and how long it is, without copying it.
        payload: JSON.stringify({
          thoughtId: id,
          changes:
            body.body === undefined
              ? body
              : { ...body, body: { changed: true, chars: body.body.length } },
        }),
      })
      .run();

    return c.json({ ok: true });
  });

  // ── time blocks ──────────────────────────────────────────────────────────
  // Planned calendar time on an open goal. Pull-based plan data: nothing
  // reminds or notifies, and a missed block changes nothing (spec:
  // .kiro/specs/time-blocks). Audit payloads carry ids only.

  // GET /thoughts/:id/blocks — the goal's blocks, earliest first.
  app.get("/:id/blocks", (c) => {
    const { id } = c.req.param();
    const thought = db.select().from(thoughts).where(eq(thoughts.id, id)).get();
    if (!thought) return c.json({ error: "Not found" }, 404);
    const rows = db
      .select()
      .from(timeBlocks)
      .where(eq(timeBlocks.thoughtId, id))
      .orderBy(timeBlocks.startsAt)
      .all();
    return c.json(rows);
  });

  // POST /thoughts/:id/blocks {startsAt, endsAt, note?}
  app.post("/:id/blocks", zValidator("json", CreateTimeBlockRequestSchema), (c) => {
    const { id } = c.req.param();
    const body = c.req.valid("json");
    const thought = db.select().from(thoughts).where(eq(thoughts.id, id)).get();
    if (!thought) return c.json({ error: "Not found" }, 404);
    if (thought.state !== "goal") {
      return c.json({ error: "Time blocks belong to open goals" }, 409);
    }
    if (Date.parse(body.endsAt) <= Date.parse(body.startsAt)) {
      return c.json({ error: "endsAt must be after startsAt" }, 400);
    }
    const blockId = newId();
    db.insert(timeBlocks)
      .values({
        id: blockId,
        thoughtId: id,
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        note: body.note ?? null,
      })
      .run();
    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "block.created",
        payload: JSON.stringify({ thoughtId: id, blockId }),
      })
      .run();
    return c.json({ id: blockId }, 201);
  });

  // DELETE /thoughts/:id/blocks/:blockId — 404 unless the block is this goal's.
  app.delete("/:id/blocks/:blockId", (c) => {
    const { id, blockId } = c.req.param();
    const block = db.select().from(timeBlocks).where(eq(timeBlocks.id, blockId)).get();
    if (!block || block.thoughtId !== id) return c.json({ error: "Not found" }, 404);
    db.delete(timeBlocks).where(eq(timeBlocks.id, blockId)).run();
    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "block.deleted",
        payload: JSON.stringify({ thoughtId: id, blockId }),
      })
      .run();
    return c.json({ ok: true });
  });

  return app;
}
