/**
 * /signals — ingress (adapter → pipeline) plus read/reclassify for the
 * extension's Signals view.
 *
 * POST /     — internal ingress endpoint. Only reachable from localhost;
 *              guarded by bearer auth. Adapters that cannot call back (e.g.
 *              a CLI pipe) can POST here instead of using the in-process sink.
 * GET /      — list signals, newest first, optionally ranged by receivedAt
 *              and filtered by direction.
 * PATCH /:id — reclassify: move a signal to a different direction. The
 *              match itself was wrong, as opposed to an override of a
 *              correct match's draft (that's /actions/:id/discard). Logged
 *              as a `signal.reclassified` event so Learnings can show the
 *              correction alongside override-driven proposals.
 */

import { zValidator } from "@hono/zod-validator";
import type { Db, NewSignal, SignalAction } from "@mind/core";
import {
  acknowledgeTrashEnabled,
  actions,
  directions,
  events,
  LinkThoughtRequestSchema,
  newId,
  parseCommitment,
  ReclassifySignalRequestSchema,
  SignalActionSchema,
  signals,
  thoughts,
} from "@mind/core";
import type { AdapterRegistry } from "@mind/pipeline";
import {
  acknowledgeSignal,
  confirmLinkSuggestion,
  dismissLinkSuggestions,
  extractWorkContext,
  ingest,
  matchSignal,
  moveSignalToTrash,
  pendingLinkSuggestions,
  previewWorkLink,
} from "@mind/pipeline";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { signalWindow } from "../signal-window.js";

const NewSignalSchema = z.object({
  adapter: z.string(),
  account: z.string().nullable().optional(),
  externalId: z.string(),
  dedupeId: z.string().optional(),
  threadId: z.string().nullable(),
  sender: z.string().min(1),
  recipients: z.array(z.string()),
  cc: z.array(z.string()).optional(),
  bcc: z.array(z.string()).optional(),
  kind: z.string(),
  subject: z.string().optional(),
  body: z.string(),
  htmlBody: z.string().optional(),
  receivedAt: z.string().datetime(),
  urgencyHint: z.number().nullable(),
});

const LinkSuggestionSchema = z.object({
  thoughtId: z.string().min(1),
});

const ReprocessSignalsRequestSchema = z.object({
  /** ISO timestamp; only signals received at or after it are candidates. */
  since: z.string().datetime().optional(),
  /** Only signals currently matched to this Direction id. */
  directionId: z.string().optional(),
  /** Re-decide every candidate, not only ones whose match changed. */
  all: z.boolean().optional(),
  /** Write the plan. Default false: the response is a dry run. */
  apply: z.boolean().optional(),
});

export function signalsRouter(db: Db, adapters: AdapterRegistry) {
  const app = new Hono();

  app.post(
    "/",
    zValidator("json", NewSignalSchema, (result, c) => {
      if (result.success) return;
      return c.json(
        {
          error: "invalid signal",
          issues: result.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
        422,
      );
    }),
    async (c) => {
      const raw = c.req.valid("json");
      const signal: NewSignal = {
        ...raw,
        receivedAt: new Date(raw.receivedAt),
      };

      // Full result, not just the disposition: callers can follow the ids to
      // the signal, Thought, and proposed action without a second request.
      const result = await ingest(db, signal, adapters);
      return c.json(result, result.disposition === "duplicate" ? 200 : 201);
    },
  );

  // GET /signals?range=1h|4h|12h|today|7d|30d|all&directionId=&adapter=&account=
  // &thoughtId=<goal id> limits it to the signals linked to that goal.
  // &since=<ISO>&until=<ISO> (since/until override range entirely, for a
  // fully custom window; range alone covers the common cases).
  app.get("/", (c) => {
    const range = c.req.query("range") ?? "today";
    const directionId = c.req.query("directionId");
    const adapter = c.req.query("adapter");
    const account = c.req.query("account");
    const thoughtId = c.req.query("thoughtId");

    const window = signalWindow(
      { range, since: c.req.query("since"), until: c.req.query("until") },
      "today",
    );

    const conditions: ReturnType<typeof sql>[] = [];
    if (window?.since) conditions.push(sql`${signals.receivedAt} >= ${window.since}`);
    if (window?.until) conditions.push(sql`${signals.receivedAt} <= ${window.until}`);
    if (directionId) conditions.push(sql`${signals.directionId} = ${directionId}`);
    if (adapter) conditions.push(sql`${signals.adapter} = ${adapter}`);
    if (account) conditions.push(sql`${signals.account} = ${account}`);
    if (thoughtId) conditions.push(sql`${signals.thoughtId} = ${thoughtId}`);

    const whereClause = conditions.length > 0 ? sql.join(conditions, sql` and `) : undefined;

    const rows = whereClause
      ? db.select().from(signals).where(whereClause).orderBy(desc(signals.receivedAt)).all()
      : db.select().from(signals).orderBy(desc(signals.receivedAt)).all();

    return c.json(rows);
  });

  /**
   * GET /signals/:id — one signal with its work context (repo, branch,
   * workflow, PR/issue key, recomputed on demand — never stored) and any
   * pending link suggestions from the ci-failure-linking pass.
   */
  app.get("/:id", (c) => {
    const { id } = c.req.param();
    const signal = db.select().from(signals).where(eq(signals.id, id)).get();
    if (!signal) return c.json({ error: "Not found" }, 404);

    const thought = signal.thoughtId
      ? (db
          .select({ id: thoughts.id, title: thoughts.title, state: thoughts.state })
          .from(thoughts)
          .where(eq(thoughts.id, signal.thoughtId))
          .get() ?? null)
      : null;

    return c.json({
      signal,
      workContext: extractWorkContext(signal.subject, signal.body),
      linkSuggestion: pendingLinkSuggestions(db, id),
      thought,
    });
  });

  /**
   * POST /signals/:id/link-suggestion — confirm a pending work-link
   * suggestion. Re-validates that the Goal is still open, then writes the
   * same signal.thought_linked event a manual link writes (actor "user").
   */
  app.post("/:id/link-suggestion", zValidator("json", LinkSuggestionSchema), (c) => {
    const { id } = c.req.param();
    const { thoughtId } = c.req.valid("json");
    const signal = db.select({ id: signals.id }).from(signals).where(eq(signals.id, id)).get();
    if (!signal) return c.json({ error: "Not found" }, 404);

    const result = confirmLinkSuggestion(db, id, thoughtId);
    if (!result.ok) return c.json({ error: result.error }, result.status);
    return c.json({ ok: true, thoughtId });
  });

  /**
   * DELETE /signals/:id/link-suggestion — dismiss pending suggestions, one
   * named Goal or all of them. Writes signal.link_dismissed for Learnings.
   */
  app.delete("/:id/link-suggestion", async (c) => {
    const { id } = c.req.param();
    const signal = db.select({ id: signals.id }).from(signals).where(eq(signals.id, id)).get();
    if (!signal) return c.json({ error: "Not found" }, 404);

    let thoughtId: string | undefined;
    try {
      const body = (await c.req.json()) as { thoughtId?: unknown };
      if (typeof body?.thoughtId === "string") thoughtId = body.thoughtId;
    } catch {
      /* no body: dismiss all pending suggestions */
    }
    dismissLinkSuggestions(db, id, thoughtId);
    return c.json({ ok: true });
  });

  /**
   * POST /signals/:id/link-preview — dry run of the work-link pass: reports
   * what would auto-link, or the suggestions it would record, without
   * writing anything. In the spirit of POST /directions/preview.
   */
  app.post("/:id/link-preview", (c) => {
    const { id } = c.req.param();
    const signal = db.select().from(signals).where(eq(signals.id, id)).get();
    if (!signal) return c.json({ error: "Not found" }, 404);

    const plan = previewWorkLink(db, signal);
    if (plan.kind === "skipped") {
      return c.json({ kind: "skipped", reason: plan.reason });
    }
    if (plan.kind === "linked") {
      const goal = db
        .select({ id: thoughts.id, title: thoughts.title })
        .from(thoughts)
        .where(eq(thoughts.id, plan.thoughtId))
        .get();
      return c.json({
        kind: "linked",
        thoughtId: plan.thoughtId,
        title: goal?.title ?? null,
        key: plan.key,
        workContext: plan.context,
      });
    }
    if (plan.kind === "none") {
      return c.json({ kind: "none", workContext: plan.context });
    }
    const titles = new Map(
      db
        .select({ id: thoughts.id, title: thoughts.title })
        .from(thoughts)
        .where(
          inArray(
            thoughts.id,
            plan.candidates.map((s) => s.thoughtId),
          ),
        )
        .all()
        .map((t) => [t.id, t.title]),
    );
    return c.json({
      kind: "suggested",
      workContext: plan.context,
      suggestions: plan.candidates.map((s) => ({
        thoughtId: s.thoughtId,
        title: titles.get(s.thoughtId) ?? null,
        reason: s.reason,
        ...(s.key ? { key: s.key } : {}),
      })),
    });
  });

  // PATCH /signals/:id — reclassify to a different direction
  app.patch("/:id", zValidator("json", ReclassifySignalRequestSchema), (c) => {
    const { id } = c.req.param();
    const { directionId, reason } = c.req.valid("json");

    const signal = db.select().from(signals).where(eq(signals.id, id)).get();
    if (!signal) return c.json({ error: "Not found" }, 404);

    const direction = db
      .select({ id: directions.id })
      .from(directions)
      .where(eq(directions.id, directionId))
      .get();
    if (!direction) return c.json({ error: "Unknown directionId" }, 422);

    const fromDirectionId = signal.directionId;

    db.update(signals).set({ directionId }).where(eq(signals.id, id)).run();

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "signal.reclassified",
        payload: JSON.stringify({
          signalId: id,
          fromDirectionId,
          toDirectionId: directionId,
          reason: reason ?? null,
        }),
      })
      .run();

    return c.json({ ok: true, fromDirectionId, toDirectionId: directionId });
  });

  /**
   * POST /signals/reprocess — re-match stored signals after Directions change.
   *
   * Matching runs once at ingest and its result is stored on the signal, so a
   * newly added or edited Direction never sees mail that already arrived.
   * This re-runs the matcher over stored rows and reports — or applies — the
   * moves. Applied moves reset the signal to `new` with a `signal.deferred`
   * event, which is exactly what `retryDeferred` picks up: classify, decide,
   * and thoughts are recomputed honestly under the new Direction instead of
   * inheriting a disposition decided under the old one.
   *
   * `all: true` re-decides signals whose match did not change too — the path
   * for "I edited this Direction's standard/posture, re-judge its mail".
   * `apply` defaults to false: the response is a plan, nothing is written.
   */
  app.post("/reprocess", zValidator("json", ReprocessSignalsRequestSchema), (c) => {
    const body = c.req.valid("json");
    const now = new Date().toISOString();

    const conditions: ReturnType<typeof sql>[] = [
      // "new" signals are already waiting on a deferred retry; the matcher
      // runs again when that retry lands, so they are not candidates.
      ne(signals.disposition, "new"),
    ];
    if (body.since) conditions.push(sql`${signals.receivedAt} >= ${body.since}`);
    if (body.directionId) {
      conditions.push(sql`${signals.directionId} = ${body.directionId}`);
    }

    const rows = db
      .select()
      .from(signals)
      .where(and(...conditions))
      .orderBy(desc(signals.receivedAt))
      .all();

    const evaluated = rows.map((row) => {
      const match = matchSignal(db, toNewSignal(row));
      const to = match?.direction.id ?? null;
      const from = row.directionId ?? null;
      return { row, from, to, changed: to !== from };
    });

    const changed = evaluated.filter((e) => e.changed);
    const planned = body.all ? evaluated : changed;
    const moves = planned.map((e) => ({ signalId: e.row.id, from: e.from, to: e.to }));

    if (body.apply) {
      db.transaction((tx) => {
        for (const e of planned) {
          tx.update(signals)
            .set({ directionId: e.to, disposition: "new" })
            .where(eq(signals.id, e.row.id))
            .run();
          tx.insert(events)
            .values({
              id: newId(),
              actor: "user",
              kind: "signal.deferred",
              payload: JSON.stringify({
                signalId: e.row.id,
                adapter: e.row.adapter,
                attempt: 1,
                reason: e.changed ? "direction changed" : "reprocess",
                nextAttemptAt: now,
              }),
            })
            .run();
        }
        tx.insert(events)
          .values({
            id: newId(),
            actor: "user",
            kind: "signals.reprocessed",
            payload: JSON.stringify({
              candidates: evaluated.length,
              changed: changed.length,
              redecided: planned.length,
            }),
          })
          .run();
      });
    }

    return c.json({
      applied: body.apply === true,
      candidates: evaluated.length,
      changed: changed.length,
      unchanged: evaluated.length - changed.length,
      redecided: planned.length,
      moves,
    });
  });

  /**
   * GET /signals/:id/explain — the full trail for one decision: the signal, the
   * Direction it matched, the Thought and commitment it produced, every action,
   * and the audit events. This is what `mind explain <id>` prints, and it is the
   * answer to "why did it do that" without reading the database by hand.
   */
  app.get("/:id/explain", (c) => {
    const { id } = c.req.param();
    const signal = db.select().from(signals).where(eq(signals.id, id)).get();
    if (!signal) return c.json({ error: "Not found" }, 404);

    const direction = signal.directionId
      ? (db.select().from(directions).where(eq(directions.id, signal.directionId)).get() ?? null)
      : null;

    const thought = signal.thoughtId
      ? (db.select().from(thoughts).where(eq(thoughts.id, signal.thoughtId)).get() ?? null)
      : null;

    const relatedActions = db.select().from(actions).where(eq(actions.signalId, id)).all();

    const threadCondition = signal.threadId
      ? sql` or json_extract(${events.payload}, '$.threadId') = ${signal.threadId}`
      : sql``;
    const relatedEvents = db
      .select()
      .from(events)
      .where(sql`json_extract(${events.payload}, '$.signalId') = ${id}${threadCondition}`)
      .orderBy(desc(events.at))
      .all();

    return c.json({
      signal,
      direction: direction
        ? {
            id: direction.id,
            name: direction.name,
            posture: direction.posture,
            autonomy: direction.autonomy,
            confidenceMin: direction.confidenceMin,
            enabled: direction.enabled,
            standard: direction.standard,
            signalActions: parseSignalActions(direction.signalActions),
          }
        : null,
      thought,
      commitment: thought ? parseCommitment(thought.commitment) : null,
      actions: relatedActions,
      events: relatedEvents,
      workContext: extractWorkContext(signal.subject, signal.body),
      linkSuggestion: pendingLinkSuggestions(db, id),
    });
  });

  /**
   * POST /signals/:id/undo — reverse a decision that did not send anything.
   *
   * Reclassify covers "the match was wrong"; this covers "it filed something it
   * should have kept". Refused once a reply from this signal has gone out,
   * because an outbound message cannot be undone by clearing a row. Borrowed
   * from smartmail's undo (references.md §2.3); the audit trail is kept — the
   * signal goes back to `new`, its proposed actions are discarded, and one
   * `signal.undone` event records what was reversed.
   */
  app.post("/:id/undo", (c) => {
    const { id } = c.req.param();
    const signal = db.select().from(signals).where(eq(signals.id, id)).get();
    if (!signal) return c.json({ error: "Not found" }, 404);
    if (signal.disposition === "new") {
      return c.json({ error: "Nothing to undo" }, 409);
    }

    const relatedActions = db.select().from(actions).where(eq(actions.signalId, id)).all();

    // A reply being handed to the provider right now counts as sent: it cannot be called back.
    const sent = relatedActions.filter(
      (action) => action.status === "sent" || action.status === "sending",
    );
    if (sent.length > 0) {
      return c.json(
        {
          error: "Cannot undo: a reply from this signal was already sent",
          actionIds: sent.map((action) => action.id),
        },
        409,
      );
    }

    for (const action of relatedActions) {
      if (action.status === "proposed" || action.status === "failed") {
        db.update(actions).set({ status: "discarded" }).where(eq(actions.id, action.id)).run();
      }
    }

    // Close the Thought only if this signal is what created it; a Thought that
    // gathered several signals stays open for the others.
    if (signal.thoughtId) {
      const siblings =
        db
          .select({ count: sql<number>`count(*)` })
          .from(signals)
          .where(and(eq(signals.thoughtId, signal.thoughtId), sql`${signals.id} != ${id}`))
          .get()?.count ?? 0;

      if (siblings === 0) {
        db.update(thoughts)
          .set({ state: "closed", updatedAt: new Date().toISOString() })
          .where(eq(thoughts.id, signal.thoughtId))
          .run();
      }
    }

    db.update(signals).set({ disposition: "new", thoughtId: null }).where(eq(signals.id, id)).run();

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "signal.undone",
        payload: JSON.stringify({
          signalId: id,
          previousDisposition: signal.disposition,
          thoughtId: signal.thoughtId,
          actionIds: relatedActions.map((action) => action.id),
        }),
      })
      .run();

    return c.json({
      ok: true,
      previousDisposition: signal.disposition,
      revertedActions: relatedActions.length,
      thoughtClosed: signal.thoughtId !== null,
    });
  });

  /**
   * PUT /signals/:id/thought — link a signal to a thought. Either names an
   * existing thought id, or a title to create a new seedling thought on
   * the spot — the same two options the mockup's thought-link picker
   * offers. Distinct from reclassify: this corrects or sets which larger
   * item a signal belongs to, not which Direction matched it.
   */
  app.put("/:id/thought", zValidator("json", LinkThoughtRequestSchema), (c) => {
    const { id } = c.req.param();
    const body = c.req.valid("json");

    const signal = db.select().from(signals).where(eq(signals.id, id)).get();
    if (!signal) return c.json({ error: "Not found" }, 404);

    let thoughtId: string;
    let created = false;

    if ("thoughtId" in body) {
      const existing = db
        .select({ id: thoughts.id })
        .from(thoughts)
        .where(eq(thoughts.id, body.thoughtId))
        .get();
      if (!existing) return c.json({ error: "Unknown thoughtId" }, 422);
      thoughtId = body.thoughtId;
    } else {
      thoughtId = newId();
      created = true;
      db.insert(thoughts)
        .values({
          id: thoughtId,
          title: body.title,
          body: signal.body,
          state: "seedling",
          directionId: signal.directionId,
        })
        .run();
    }

    const previousThoughtId = signal.thoughtId;

    db.update(signals).set({ thoughtId }).where(eq(signals.id, id)).run();

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "signal.thought_linked",
        payload: JSON.stringify({
          signalId: id,
          thoughtId,
          previousThoughtId,
          createdThought: created,
        }),
      })
      .run();

    return c.json({ ok: true, thoughtId, created });
  });

  /**
   * DELETE /signals/:id/thought — unlink without touching the thought
   * itself (it may still have other signals attached, or be worth keeping
   * on its own). The reverse of PUT above.
   */
  app.delete("/:id/thought", (c) => {
    const { id } = c.req.param();
    const signal = db.select().from(signals).where(eq(signals.id, id)).get();
    if (!signal) return c.json({ error: "Not found" }, 404);
    if (!signal.thoughtId) return c.json({ error: "Not linked to a thought" }, 409);

    const previousThoughtId = signal.thoughtId;

    db.update(signals).set({ thoughtId: null }).where(eq(signals.id, id)).run();

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "signal.thought_unlinked",
        payload: JSON.stringify({ signalId: id, previousThoughtId }),
      })
      .run();

    return c.json({ ok: true, previousThoughtId });
  });

  /**
   * PUT /signals/:id/reviewed — mark a signal reviewed: "I've seen this,
   * nothing more to do," for signals that never had an action to approve
   * or discard in the first place (information/acknowledgement signals,
   * or anything filed/promoted without a draft). DELETE clears it.
   */
  app.put("/:id/reviewed", (c) => {
    const { id } = c.req.param();
    const signal = db.select().from(signals).where(eq(signals.id, id)).get();
    if (!signal) return c.json({ error: "Not found" }, 404);

    const at = new Date().toISOString();
    db.update(signals).set({ reviewedAt: at }).where(eq(signals.id, id)).run();

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "signal.reviewed",
        payload: JSON.stringify({ signalId: id }),
      })
      .run();

    return c.json({ ok: true, reviewedAt: at });
  });

  /**
   * POST /signals/:id/acknowledge — "seen, nothing more to do", in one step:
   * marks the signal reviewed, closes its linked thought, and dismisses any
   * proposed reply. Dismissed (not discarded) so that acknowledging does not
   * count as rejecting the draft in the direction's override rate.
   */
  app.post("/:id/acknowledge", async (c) => {
    const { id } = c.req.param();
    const done = acknowledgeSignal(db, id, "user");
    if (!done) return c.json({ error: "Not found" }, 404);
    // With the acknowledge-trash switch on, acknowledging mail also trashes it.
    // The acknowledge itself already succeeded; a stopped move is reported, not fatal.
    const trash = acknowledgeTrashEnabled() ? await moveSignalToTrash(db, adapters, id) : null;
    return c.json({
      ok: true,
      ...done,
      trash: trash ? (trash.ok ? "trashed" : trash.error) : null,
    });
  });

  app.delete("/:id/reviewed", (c) => {
    const { id } = c.req.param();
    const signal = db.select().from(signals).where(eq(signals.id, id)).get();
    if (!signal) return c.json({ error: "Not found" }, 404);

    db.update(signals).set({ reviewedAt: null }).where(eq(signals.id, id)).run();

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "signal.review_cleared",
        payload: JSON.stringify({ signalId: id }),
      })
      .run();

    return c.json({ ok: true });
  });

  return app;
}

/** Stored signal → the shape the matcher expects. Same fields deferred-retry rebuilds. */
function toNewSignal(row: typeof signals.$inferSelect): NewSignal {
  return {
    adapter: row.adapter,
    ...(row.account ? { account: row.account } : {}),
    externalId: row.externalId,
    threadId: row.threadId,
    sender: row.sender,
    recipients: JSON.parse(row.recipients) as string[],
    ...(row.cc ? { cc: JSON.parse(row.cc) as string[] } : {}),
    ...(row.bcc ? { bcc: JSON.parse(row.bcc) as string[] } : {}),
    kind: row.kind,
    ...(row.subject ? { subject: row.subject } : {}),
    body: row.body,
    ...(row.htmlBody ? { htmlBody: row.htmlBody } : {}),
    receivedAt: new Date(row.receivedAt),
    urgencyHint: row.urgencyHint,
  };
}

/** Re-validates the stored JSON so a bad row can never reach the extension as an action. */
function parseSignalActions(json: string | null): SignalAction[] {
  if (!json) return [];
  try {
    const parsed = z.array(SignalActionSchema).safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}
