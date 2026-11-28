/**
 * /resolutions — emails the pull request and issue rule wants to move to Trash
 * (pr-resolution spec).
 *
 * GET  /resolutions              moves waiting for approval, and recent moves
 * POST /resolutions/:id/trash    approve one: every gate except autonomy still applies
 * POST /resolutions/:id/keep     keep the email; nothing changes in the mailbox
 * POST /resolutions/:id/restore  take a moved email back out of Trash
 *
 * `:id` is the `trash` action's id. Paired devices cannot POST here
 * (devices.ts); only the operator's own token can.
 */

import { actions, type Db, signals } from "@mind/core";
import { type AdapterRegistry, approveTrash, keepMail, restoreTrash } from "@mind/pipeline";
import { and, desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { dismissedDigestIds } from "../time-sensitive-query.js";

const LIST_LIMIT = 100;

export function resolutionsRouter(db: Db, adapters: AdapterRegistry) {
  const app = new Hono();

  app.get("/", (c) => {
    const cleared = dismissedDigestIds(db, new Date());
    const rows = db
      .select({ action: actions, signal: signals })
      .from(actions)
      .innerJoin(signals, eq(actions.signalId, signals.id))
      .where(and(eq(actions.kind, "trash"), inArray(actions.status, ["trash_pending", "trashed"])))
      .orderBy(desc(actions.createdAt))
      .limit(LIST_LIMIT)
      .all()
      // A moved email the operator cleared from the Digest stays cleared. Moves still
      // waiting for approval are decisions, so they are never filtered.
      .filter(({ action }) => action.status !== "trashed" || !cleared.has(action.id));
    return c.json(
      rows.map(({ action, signal }) => {
        let detail: { key?: string; state?: string; rule?: string } = {};
        try {
          detail = JSON.parse(action.payload);
        } catch {
          /* show what we can */
        }
        return {
          id: action.id,
          signalId: signal.id,
          status: action.status,
          key: detail.key ?? null,
          state: detail.state ?? null,
          rule: detail.rule ?? null,
          sender: signal.sender,
          subject: signal.subject,
          receivedAt: signal.receivedAt,
          at: action.createdAt,
          movedAt: action.sentAt,
        };
      }),
    );
  });

  const reply = (
    c: { json: (b: unknown, s?: 200 | 404 | 409 | 502) => Response },
    r: Awaited<ReturnType<typeof approveTrash>>,
  ) => (r.ok ? c.json(r) : c.json({ error: r.error }, r.status as 404 | 409 | 502));

  app.post("/:id/trash", async (c) =>
    reply(c, await approveTrash(db, adapters, c.req.param("id"))),
  );
  app.post("/:id/keep", (c) => reply(c, keepMail(db, c.req.param("id"))));
  app.post("/:id/restore", async (c) =>
    reply(c, await restoreTrash(db, adapters, c.req.param("id"))),
  );

  return app;
}
