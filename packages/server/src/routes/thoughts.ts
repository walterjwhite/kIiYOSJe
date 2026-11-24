import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { zValidator } from "@hono/zod-validator";
import {
  thoughts,
  events,
  newId,
  CreateThoughtRequestSchema,
  UpdateThoughtRequestSchema,
  ThoughtStateSchema,
} from "@mind/core";
import type { Db } from "@mind/core";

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

  return app;
}
