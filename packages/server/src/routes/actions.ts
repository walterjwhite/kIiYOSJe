import { createHash } from "node:crypto";
import { zValidator } from "@hono/zod-validator";
import type { Db, OutboundDraft, SendResult } from "@mind/core";
import {
  actions,
  describeError,
  directions,
  draftHash,
  events,
  logger,
  newId,
  signals,
  thoughts,
} from "@mind/core";
import type { AdapterRegistry, ClassifierOutput } from "@mind/pipeline";
import {
  approvalGates,
  asSignal,
  charterTextForGoal,
  claimSend,
  draft,
  learningsForPrompt,
  markSendFailed,
  markSent,
  markThreadAwaitingReply,
  onConversationMessageDiscarded,
  onConversationMessageSent,
  syncQuestionsForAction,
} from "@mind/pipeline";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

/** What an approval may carry: the fingerprint of the draft the operator was shown. */
const SendActionSchema = z.object({
  bodyHash: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional(),
});

const PatchActionSchema = z.object({
  body: z.string().min(1),
});

const SteerActionRequestSchema = z.object({
  note: z.string().trim().min(1).max(800),
});

/**
 * The classifier's answer is not stored on the action, and a regeneration does
 * not need all of it: `draft()` uses intent, kind, urgency and answerability as
 * guidance, and the reply was already drafted once. The kind and urgency are
 * the stored values; the rest is labelled honestly rather than invented in
 * detail. Nothing here can change a disposition, a gate or a recipient.
 */
function classifierForSignal(row: typeof signals.$inferSelect): ClassifierOutput {
  const hint = row.urgencyHint;
  return {
    confidence: 0.5,
    intent: "regenerated from an operator note",
    signalKind: (row.signalKind ?? "other") as ClassifierOutput["signalKind"],
    urgency: hint === null ? "low" : hint >= 0.7 ? "high" : hint >= 0.4 ? "medium" : "low",
    commitment: null,
    commitmentDueDate: null,
    escalateBy: row.escalateBy,
    sensitiveTopics: [],
    answerable: true,
    answerBlocker: null,
  };
}

/** A stable fingerprint of a note, so the audit log never stores its text. */
function noteHash(note: string): string {
  return createHash("sha256")
    .update(note.replace(/\s+/g, " ").trim().toLowerCase())
    .digest("hex")
    .slice(0, 16);
}

export function actionsRouter(db: Db, adapters: AdapterRegistry) {
  const app = new Hono();

  // GET /actions?status=
  app.get("/", (c) => {
    const status = c.req.query("status");
    const rows = status
      ? db.select().from(actions).where(eq(actions.status, status)).all()
      : db.select().from(actions).all();
    return c.json(rows);
  });

  // POST /actions/:id/send — human approval
  app.post("/:id/send", async (c) => {
    const { id } = c.req.param();
    // Read the request first: everything from reading the action to claiming it is then
    // synchronous, so an edit cannot land between the check and the send.
    const approved = SendActionSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!approved.success) return c.json({ error: "Invalid approval" }, 400);
    const action = db.select().from(actions).where(eq(actions.id, id)).get();

    if (!action) return c.json({ error: "Not found" }, 404);
    if (action.status !== "proposed")
      return c.json({ error: "Action is not in proposed state" }, 409);

    // An approval is for the text the operator was shown. Edited text needs a new approval.
    const shownHash = approved.data.bodyHash;
    let currentBody = "";
    try {
      currentBody = (JSON.parse(action.payload) as { body?: string }).body ?? "";
    } catch {
      return c.json({ error: "Malformed action payload" }, 500);
    }
    const refusal =
      shownHash !== undefined
        ? shownHash !== draftHash(currentBody)
          ? ({
              code: "draft_changed",
              error:
                "The draft changed after you opened it. Read the current text, then approve it again.",
            } as const)
          : null
        : action.originalBody !== null
          ? ({
              code: "approval_required",
              error: "This draft was edited. Open it, read the current text, and approve it again.",
            } as const)
          : null;
    if (refusal) {
      db.insert(events)
        .values({
          id: newId(),
          actor: "user",
          kind: "action.send_refused",
          payload: JSON.stringify({ actionId: id, reason: refusal.code }),
        })
        .run();
      return c.json(refusal, refusal.code === "draft_changed" ? 409 : 428);
    }

    // A human approval authorizes its own send. It still needs an adapter that can send, no
    // pause flag, and text (send-gates.ts). Each refusal names the gate that stopped it.
    const adapter = adapters.get(action.adapter);
    const gates = approvalGates({
      adapterCanSend: adapter?.send !== undefined && adapter.capabilities.canSend,
      body: currentBody,
    });
    if (!gates.allowed || !adapter?.send) {
      db.insert(events)
        .values({
          id: newId(),
          actor: "user",
          kind: "action.send_refused",
          payload: JSON.stringify({
            actionId: id,
            reason: "gate",
            gates: gates.gates,
            blockedBy: gates.blockedBy,
          }),
        })
        .run();
      if (gates.blockedBy.includes("notPaused")) {
        return c.json({ error: "Sends are paused. Run `mind resume` first." }, 423);
      }
      if (gates.blockedBy.includes("nonEmpty") && !gates.blockedBy.includes("adapterCanSend")) {
        return c.json({ error: "The draft is empty. Write a reply before sending." }, 422);
      }
      return c.json({ error: `Adapter '${action.adapter}' cannot send` }, 422);
    }

    let draft: OutboundDraft;
    try {
      draft = JSON.parse(action.payload) as OutboundDraft;
    } catch {
      return c.json({ error: "Malformed action payload" }, 500);
    }

    const now = new Date().toISOString();
    // One atomic claim, recorded before the provider is called (send-intent.ts). A second
    // request for the same draft finds it already claimed and does not send.
    const claimed = claimSend(db, id, "user", { adapter: action.adapter, gates: gates.gates });
    if (claimed === null) {
      db.insert(events)
        .values({
          id: newId(),
          actor: "user",
          kind: "action.send_refused",
          payload: JSON.stringify({ actionId: id, reason: "already_claimed" }),
        })
        .run();
      return c.json({ error: "Action is not in proposed state" }, 409);
    }
    let result: SendResult;
    try {
      // Called on the adapter, not detached: the adapters' send methods use `this`.
      result = await adapter.send(draft);
    } catch (err) {
      markSendFailed(db, id);
      // The provider's message can quote the recipient or the text: record its class and status only.
      db.insert(events)
        .values({
          id: newId(),
          actor: "user",
          kind: "action.failed",
          payload: JSON.stringify({ actionId: id, error: describeError(err) }),
        })
        .run();
      return c.json({ error: "Send failed" }, 502);
    }

    markSent(db, id, now);
    // Open questions this message carried are now asked (spec: clarifications).
    syncQuestionsForAction(db, id, "sent", now);
    onConversationMessageSent(db, id, now);

    // Two-sided tracking: a send only counts as absorption once the other side
    // answers. Without this, "absorbed" hides a thread that went quiet.
    let awaitingReply = false;
    if (action.signalId) {
      const sentSignal = db
        .select({ threadId: signals.threadId })
        .from(signals)
        .where(eq(signals.id, action.signalId))
        .get();
      if (sentSignal?.threadId) {
        markThreadAwaitingReply(db, sentSignal.threadId, now, action.thoughtId);
        awaitingReply = true;
      }
    }

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "action.sent",
        payload: JSON.stringify({
          actionId: id,
          externalId: result.externalId,
          awaitingReply,
        }),
      })
      .run();

    return c.json({ ok: true, externalId: result.externalId, awaitingReply });
  });

  // POST /actions/:id/discard
  app.post("/:id/discard", (c) => {
    const { id } = c.req.param();
    const action = db.select().from(actions).where(eq(actions.id, id)).get();

    if (!action) return c.json({ error: "Not found" }, 404);
    if (action.status !== "proposed")
      return c.json({ error: "Action is not in proposed state" }, 409);

    db.update(actions).set({ status: "discarded" }).where(eq(actions.id, id)).run();
    syncQuestionsForAction(db, id, "discarded");
    onConversationMessageDiscarded(db, id);

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "action.discarded",
        payload: JSON.stringify({ actionId: id }),
      })
      .run();

    // ── Auto-disable direction at >20 % override rate ─────────────────────
    if (action.signalId) {
      const signal = db
        .select({ directionId: signals.directionId })
        .from(signals)
        .where(eq(signals.id, action.signalId))
        .get();

      const directionId = signal?.directionId ?? null;

      if (directionId) {
        const totalRow = db
          .select({ count: sql<number>`count(*)` })
          .from(actions)
          .innerJoin(signals, eq(actions.signalId, signals.id))
          .where(
            sql`${signals.directionId} = ${directionId} and ${actions.status} in ('proposed','sent','discarded')`,
          )
          .get();

        const discardedRow = db
          .select({ count: sql<number>`count(*)` })
          .from(actions)
          .innerJoin(signals, eq(actions.signalId, signals.id))
          .where(sql`${signals.directionId} = ${directionId} and ${actions.status} = 'discarded'`)
          .get();

        const total = totalRow?.count ?? 0;
        const discarded = discardedRow?.count ?? 0;

        if (total >= 5 && discarded / total > 0.2) {
          const overrideRate = discarded / total;

          db.update(directions)
            .set({ enabled: false, updatedAt: new Date().toISOString() })
            .where(eq(directions.id, directionId))
            .run();

          db.insert(events)
            .values({
              id: newId(),
              actor: "system",
              kind: "direction.auto-disabled",
              payload: JSON.stringify({
                directionId,
                overrideRate,
                total,
                discarded,
              }),
            })
            .run();

          logger.warn(
            { directionId, overrideRate, total, discarded },
            "direction auto-disabled: override rate exceeded 20%",
          );
        }
      }
    }

    return c.json({ ok: true });
  });

  // POST /actions/:id/steer — regenerate this one proposed reply with an
  // operator note. The note goes into the drafter's prompt once and is never
  // carried to the next signal's prompt: a throwaway remark must not become
  // standing policy. The action stays proposed and is never sent here, so the
  // send gates and the pause flag are untouched.
  app.post("/:id/steer", zValidator("json", SteerActionRequestSchema), async (c) => {
    const { id } = c.req.param();
    const { note } = c.req.valid("json");

    const action = db.select().from(actions).where(eq(actions.id, id)).get();
    if (!action) return c.json({ error: "Not found" }, 404);
    if (action.status !== "proposed")
      return c.json({ error: "Action is not in proposed state" }, 409);
    if (!action.signalId) return c.json({ error: "Action has no signal to regenerate" }, 409);
    if (action.kind !== "reply") return c.json({ error: "Only a reply draft can be steered" }, 422);

    let outbound: OutboundDraft;
    try {
      outbound = JSON.parse(action.payload) as OutboundDraft;
    } catch {
      return c.json({ error: "Malformed action payload" }, 500);
    }

    const signal = db.select().from(signals).where(eq(signals.id, action.signalId)).get();
    if (!signal) return c.json({ error: "Not found" }, 404);

    const thought = action.thoughtId
      ? db.select().from(thoughts).where(eq(thoughts.id, action.thoughtId)).get()
      : undefined;
    const directionId = signal.directionId ?? thought?.directionId ?? null;
    const direction = directionId
      ? db.select().from(directions).where(eq(directions.id, directionId)).get()
      : undefined;
    if (!direction) {
      return c.json({ error: "No Direction is linked to this message" }, 422);
    }

    const body = await asSignal(action.signalId, () =>
      draft({
        senderBody: signal.body,
        sender: signal.sender,
        standard: direction.standard,
        classifierOutput: classifierForSignal(signal),
        responsePrompt: direction.responsePrompt,
        charter: charterTextForGoal(db, thought?.state === "goal" ? thought.id : null),
        learnings: learningsForPrompt("draft", direction.id).text,
        steer: note,
      }),
    );
    if (body === null || body.trim() === "") {
      return c.json(
        { error: "the model could not be reached; the draft is unchanged and can be retried" },
        502,
      );
    }

    const originalBody = action.originalBody ?? outbound.body;
    outbound.body = body;
    db.update(actions)
      .set({ payload: JSON.stringify(outbound), originalBody })
      .where(eq(actions.id, id))
      .run();

    // "Same note again" is the signal that a remark was not throwaway. The
    // count is per goal when there is one, so the extension can offer to make
    // the note part of a charter (task 9) — the note itself is only a hash.
    const hash = noteHash(note);
    const subjectKey = action.thoughtId ?? action.signalId ?? id;
    let prior = 0;
    for (const e of db.select().from(events).all()) {
      if (e.kind !== "action.steer") continue;
      try {
        const p = JSON.parse(e.payload) as { subjectKey?: unknown; noteHash?: unknown };
        if (p.subjectKey === subjectKey && p.noteHash === hash) prior += 1;
      } catch {
        /* an unreadable steer event counts for nothing */
      }
    }
    const repeatSteers = prior + 1;

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "action.steer",
        payload: JSON.stringify({
          actionId: id,
          signalId: action.signalId,
          thoughtId: action.thoughtId,
          subjectKey,
          noteHash: hash,
          repeatSteers,
        }),
      })
      .run();

    return c.json({
      ok: true,
      body,
      repeatSteers,
      goalId: thought?.state === "goal" ? thought.id : null,
    });
  });

  // PATCH /actions/:id — edit draft body before sending
  app.patch("/:id", zValidator("json", PatchActionSchema), (c) => {
    const { id } = c.req.param();
    const { body: newBody } = c.req.valid("json");

    const action = db.select().from(actions).where(eq(actions.id, id)).get();

    if (!action) return c.json({ error: "Not found" }, 404);
    if (action.status !== "proposed")
      return c.json({ error: "Action is not in proposed state" }, 409);

    let draft: OutboundDraft;
    try {
      draft = JSON.parse(action.payload) as OutboundDraft;
    } catch {
      return c.json({ error: "Malformed action payload" }, 500);
    }

    const originalBody = action.originalBody ?? draft.body;
    draft.body = newBody;

    db.update(actions)
      .set({ payload: JSON.stringify(draft), originalBody })
      .where(eq(actions.id, id))
      .run();

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "action.edited",
        payload: JSON.stringify({ actionId: id }),
      })
      .run();

    return c.json({ ok: true });
  });

  return app;
}
