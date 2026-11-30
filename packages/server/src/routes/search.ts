/**
 * GET /search — global recall across the ledger.
 *
 * `?q=` is free text (whitespace-separated terms, OR-matched through FTS5);
 * `?limit=` caps hits per group (default 20, max 50). Returns
 * `{ groups: [{ type, hits: [{ id, title, snippet, at }] }] }` in the fixed
 * order signal, goal, direction, question, action, note; empty groups are
 * omitted. GET maps to the `read` device scope — no deviceAccess change.
 *
 * Snippets are excerpts of stored body text shown locally only; the query
 * and results never reach logs or a model provider.
 */

import { zValidator } from "@hono/zod-validator";
import type { Db } from "@mind/core";
import { search } from "@mind/core";
import { Hono } from "hono";
import { z } from "zod";

const QuerySchema = z.object({
  q: z.string().max(500).default(""),
  // Per-group cap: default 20, clamped at 50 rather than rejected, so a UI
  // asking for "all" still gets an answer.
  limit: z.coerce.number().int().min(1).default(20),
});

export function searchRouter(db: Db) {
  const app = new Hono();
  app.get("/", zValidator("query", QuerySchema), (c) => {
    const { q, limit } = c.req.valid("query");
    return c.json(search(db, q, Math.min(limit, 50)));
  });
  return app;
}
