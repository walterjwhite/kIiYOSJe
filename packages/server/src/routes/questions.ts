/**
 * /thoughts/:id/questions — open questions on a goal (spec: clarifications).
 *
 * GET    /thoughts/:id/questions              the list, in the operator's order
 * POST   /thoughts/:id/questions              add one
 * PATCH  /thoughts/:id/questions/:qid         edit text, move, drop, restore, mark answered
 * POST   /thoughts/:id/questions/suggest      the model suggests more (stored as `suggested`)
 * POST   /thoughts/:id/questions/ask          the open questions as one proposed reply in the Queue
 * GET    /thoughts/:id/conversation           the conversation an Ask started, if any
 * PATCH  /thoughts/:id/conversation           take over, stop, or resume it (spec: conversations)
 *
 * Ask never sends. It writes a proposed action exactly as a drafted reply does, so
 * approval, the send gates and the idempotency rules are the existing ones. The
 * recipient comes from a signal linked to the goal, never from question text or
 * model output. Events hold ids and counts only.
 */

import { zValidator } from "@hono/zod-validator";
import type { Db, OutboundDraft } from "@mind/core";
import {
  actions,
  clarifySettings,
  events,
  goalQuestions,
  logger,
  MAX_GOAL_QUESTIONS,
  MAX_QUESTION_CHARS,
  newId,
  signals,
  thoughts,
} from "@mind/core";
import type { AdapterRegistry } from "@mind/pipeline";
import {
  ASK_TEMPLATE_VERSION,
  askMessage,
  conversationForGoal,
  describeModelError,
  normalizeQuestion,
  setConversationState,
  shouldAutoAccept,
  startConversation,
  suggestQuestions,
} from "@mind/pipeline";
import { and, asc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

const TextSchema = z.string().trim().min(1).max(MAX_QUESTION_CHARS);
const AddSchema = z.object({ text: TextSchema });
const PatchSchema = z.object({
  text: TextSchema.optional(),
  /** Moves the question: accept a suggestion, drop, restore, mark answered, or reopen. */
  status: z.enum(["open", "dropped", "answered"]).optional(),
  position: z.number().int().min(0).max(10_000).optional(),
  answerSignalId: z.string().min(1).max(100).nullable().optional(),
});
const SuggestSchema = z.object({ signalId: z.string().min(1).max(100).optional() });
const AskSchema = z.object({ signalId: z.string().min(1).max(100) });

type Row = typeof goalQuestions.$inferSelect;

/** Which status moves the operator may make. `asked` is set only by a send. */
const MOVES: Record<string, readonly string[]> = {
  suggested: ["open", "dropped"],
  open: ["dropped", "answered"],
  asked: ["open", "dropped", "answered"],
  answered: ["open"],
  dropped: ["open"],
};

function record(db: Db, kind: string, payload: Record<string, unknown>): void {
  db.insert(events)
    .values({ id: newId(), actor: "user", kind, payload: JSON.stringify(payload) })
    .run();
}

export function questionsRouter(db: Db, adapters: AdapterRegistry) {
  const app = new Hono();

  const goal = (id: string) =>
    db
      .select()
      .from(thoughts)
      .where(and(eq(thoughts.id, id), eq(thoughts.state, "goal")))
      .get();

  const list = (thoughtId: string): Row[] =>
    db
      .select()
      .from(goalQuestions)
      .where(eq(goalQuestions.thoughtId, thoughtId))
      .orderBy(asc(goalQuestions.position), asc(goalQuestions.createdAt))
      .all();

  const nextPosition = (rows: Row[]): number =>
    rows.reduce((max, r) => Math.max(max, r.position), -1) + 1;

  app.get("/:id/questions", (c) => {
    const { id } = c.req.param();
    if (!goal(id)) return c.json({ error: "No such goal" }, 404);
    return c.json(list(id));
  });

  app.post("/:id/questions", zValidator("json", AddSchema), (c) => {
    const { id } = c.req.param();
    if (!goal(id)) return c.json({ error: "No such goal" }, 404);
    const { text } = c.req.valid("json");
    const rows = list(id);
    if (rows.length >= MAX_GOAL_QUESTIONS) {
      return c.json({ error: `a goal holds at most ${MAX_GOAL_QUESTIONS} questions` }, 422);
    }
    const qid = newId();
    db.insert(goalQuestions)
      .values({
        id: qid,
        thoughtId: id,
        text,
        author: "operator",
        status: "open",
        position: nextPosition(rows),
      })
      .run();
    record(db, "clarification.added", { goalId: id, questionId: qid });
    return c.json({ id: qid }, 201);
  });

  app.patch("/:id/questions/:qid", zValidator("json", PatchSchema), (c) => {
    const { id, qid } = c.req.param();
    const q = db.select().from(goalQuestions).where(eq(goalQuestions.id, qid)).get();
    if (!q || q.thoughtId !== id) return c.json({ error: "No such question" }, 404);
    const body = c.req.valid("json");
    const now = new Date().toISOString();

    const changes: Partial<typeof goalQuestions.$inferInsert> = { updatedAt: now };
    if (body.text !== undefined && body.text !== q.text) {
      changes.text = body.text;
      // The operator's edit makes the words theirs.
      changes.author = "operator";
    }
    if (body.position !== undefined) changes.position = body.position;
    if (body.status !== undefined && body.status !== q.status) {
      if (!MOVES[q.status]?.includes(body.status)) {
        return c.json({ error: `a ${q.status} question cannot become ${body.status}` }, 422);
      }
      changes.status = body.status;
      if (body.status === "answered") changes.answeredAt = now;
      if (body.status === "open") {
        changes.answeredAt = null;
        changes.answerSignalId = null;
      }
    }
    if (body.answerSignalId !== undefined) {
      if (body.answerSignalId !== null) {
        const s = db.select().from(signals).where(eq(signals.id, body.answerSignalId)).get();
        if (!s || s.thoughtId !== id) {
          return c.json({ error: "the answering signal must be linked to this goal" }, 422);
        }
      }
      changes.answerSignalId = body.answerSignalId;
    }

    db.update(goalQuestions).set(changes).where(eq(goalQuestions.id, qid)).run();
    // A decision on a model suggestion is what the trust threshold counts.
    if (q.status === "suggested" && changes.status === "open") {
      record(db, "clarification.suggestion_accepted", { goalId: id, questionId: qid });
    } else if (q.status === "suggested" && changes.status === "dropped") {
      record(db, "clarification.suggestion_rejected", { goalId: id, questionId: qid });
    }
    const kind =
      changes.status === "answered"
        ? "clarification.answered"
        : changes.status === "dropped"
          ? "clarification.dropped"
          : "clarification.updated";
    record(db, kind, { goalId: id, questionId: qid });
    return c.json({ ok: true });
  });

  app.post("/:id/questions/suggest", zValidator("json", SuggestSchema), async (c) => {
    const { id } = c.req.param();
    const thought = goal(id);
    if (!thought) return c.json({ error: "No such goal" }, 404);
    const { signalId } = c.req.valid("json");

    let signalText = "";
    if (signalId) {
      const s = db.select().from(signals).where(eq(signals.id, signalId)).get();
      if (!s || s.thoughtId !== id) {
        return c.json({ error: "the signal must be linked to this goal" }, 422);
      }
      signalText = [s.subject, s.body].filter(Boolean).join("\n\n");
    }

    const rows = list(id);
    const room = MAX_GOAL_QUESTIONS - rows.length;
    if (room <= 0) {
      return c.json({ error: `a goal holds at most ${MAX_GOAL_QUESTIONS} questions` }, 422);
    }

    let fresh: string[] | null;
    try {
      fresh = await suggestQuestions({
        goalTitle: thought.title,
        goalNotes: thought.body,
        existing: rows.filter((r) => r.status !== "dropped").map((r) => r.text),
        signalText,
      });
    } catch (err) {
      const reason = describeModelError(err);
      logger.warn({ goalId: id, reason }, "clarify: suggestion failed");
      const detail = [reason.type, reason.statusCode, reason.code].filter(Boolean).join(" ");
      return c.json(
        {
          error: `the model could not be reached or gave an unusable answer (${detail}); the list is unchanged and can be retried`,
          reason,
        },
        502,
      );
    }
    if (fresh === null) return c.json({ error: "no AI provider is configured" }, 503);

    // Once the operator's own threshold and history say so, suggestions are accepted unasked.
    const auto = shouldAutoAccept(db, clarifySettings());
    // A repeat of a dropped question is also left out: the operator already said no.
    const known = new Set(rows.map((r) => normalizeQuestion(r.text)));
    let position = nextPosition(rows);
    const added: string[] = [];
    for (const text of fresh.slice(0, room)) {
      if (known.has(normalizeQuestion(text))) continue;
      const qid = newId();
      db.insert(goalQuestions)
        .values({
          id: qid,
          thoughtId: id,
          text,
          author: "model",
          status: auto ? "open" : "suggested",
          position,
        })
        .run();
      position += 1;
      added.push(qid);
    }
    db.insert(events)
      .values({
        id: newId(),
        actor: "system",
        kind: "clarification.suggested",
        payload: JSON.stringify({ goalId: id, count: added.length, autoAccepted: auto }),
      })
      .run();
    return c.json({ added: added.length, questions: list(id) });
  });

  app.post("/:id/questions/ask", zValidator("json", AskSchema), (c) => {
    const { id } = c.req.param();
    if (!goal(id)) return c.json({ error: "No such goal" }, 404);
    const { signalId } = c.req.valid("json");
    const signal = db.select().from(signals).where(eq(signals.id, signalId)).get();
    if (!signal || signal.thoughtId !== id) {
      return c.json({ error: "choose a signal linked to this goal to reply to" }, 422);
    }

    const rows = list(id);
    const open = rows.filter((r) => r.status === "open");
    if (open.length === 0) return c.json({ error: "there are no open questions to ask" }, 422);

    // Questions already waiting in an unsent draft are not asked twice.
    const waiting = new Set(
      open
        .map((r) => r.actionId)
        .filter((a): a is string => a !== null)
        .filter(
          (a) => db.select().from(actions).where(eq(actions.id, a)).get()?.status === "proposed",
        ),
    );
    const toAsk = open.filter((r) => r.actionId === null || !waiting.has(r.actionId));
    if (toAsk.length === 0) {
      return c.json({ error: "these questions are already waiting in the Queue" }, 409);
    }

    const body = askMessage(toAsk.map((r) => r.text));
    const adapter = adapters.get(signal.adapter);
    if (!adapter?.send) {
      // Nothing is claimed as posted: the operator gets the text to send themselves.
      return c.json({
        postable: false,
        text: body,
        reason: `${signal.adapter} cannot send replies, so copy the questions and post them there yourself`,
      });
    }

    const outbound: OutboundDraft = {
      to: [signal.sender],
      body,
      threadId: signal.threadId,
      replyToExternalId: signal.externalId,
    };
    const actionId = newId();
    db.transaction((tx) => {
      tx.insert(actions)
        .values({
          id: actionId,
          thoughtId: id,
          signalId: signal.id,
          kind: "reply",
          payload: JSON.stringify(outbound),
          status: "proposed",
          adapter: signal.adapter,
          account: signal.account ?? null,
          // The numbered questions are a fixed text: no model wrote this message.
          promptVersions: JSON.stringify({ askTemplate: ASK_TEMPLATE_VERSION }),
          modelId: null,
        })
        .run();
      tx.update(goalQuestions)
        .set({ actionId, updatedAt: new Date().toISOString() })
        .where(
          inArray(
            goalQuestions.id,
            toAsk.map((r) => r.id),
          ),
        )
        .run();
    });
    // Replies from this person in this thread now belong to a conversation.
    const conversationId = startConversation(db, {
      thoughtId: id,
      signalId: signal.id,
      adapter: signal.adapter,
      account: signal.account ?? null,
      threadId: signal.threadId,
      counterpart: signal.sender,
    });
    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "clarification.asked",
        payload: JSON.stringify({ goalId: id, actionId, count: toAsk.length }),
      })
      .run();
    return c.json({ postable: true, actionId, count: toAsk.length, conversationId }, 201);
  });

  app.get("/:id/conversation", (c) => {
    const { id } = c.req.param();
    if (!goal(id)) return c.json({ error: "No such goal" }, 404);
    const convo = conversationForGoal(db, id);
    return c.json({ conversation: convo ?? null, settings: clarifySettings() });
  });

  app.patch(
    "/:id/conversation",
    zValidator("json", z.object({ state: z.enum(["manual", "stopped", "auto"]) })),
    (c) => {
      const { id } = c.req.param();
      if (!goal(id)) return c.json({ error: "No such goal" }, 404);
      const convo = conversationForGoal(db, id);
      if (!convo) return c.json({ error: "this goal has no conversation" }, 404);
      const { state } = c.req.valid("json");
      if (!setConversationState(db, convo.id, state)) {
        return c.json({ error: `a ${convo.state} conversation cannot become ${state}` }, 422);
      }
      return c.json({ ok: true });
    },
  );

  return app;
}
