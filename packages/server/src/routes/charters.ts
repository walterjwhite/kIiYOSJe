/**
 * Goal charters — spec: .kiro/specs/goal-charters.
 *
 * A charter belongs to one goal Thought and asks at most three questions before
 * it must propose something. The cap is enforced here, not left to a prompt: a
 * model that keeps asking is refused by the server.
 *
 * The output is a drafted Direction, never an enabled one. Proposing refuses
 * anything above `autonomy: observe`, so no amount of charter text can widen
 * what the system is allowed to do. Accepting records the operator's decision
 * and returns the draft; the operator creates directions/<id>.yaml, which is
 * why this route never writes under directions/.
 *
 * The draft is stored on the row, so closing the panel loses nothing
 * (requirement 4). Turns live on the row too and never in `thoughts.body`,
 * which is the operator's own text.
 */

import { zValidator } from "@hono/zod-validator";
import type { Db } from "@mind/core";
import {
  AddCharterTurnRequestSchema,
  CHARTER_MAX_QUESTIONS,
  CHARTER_MAX_TURNS,
  charters,
  events,
  newId,
  ProposeCharterRequestSchema,
  thoughts,
} from "@mind/core";
import type { DirectionProposal } from "@mind/pipeline";
import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";

type CharterRow = typeof charters.$inferSelect;

interface CharterTurn {
  at: string;
  author: "operator" | "model";
  kind: "question" | "answer" | "note";
  text: string;
}

/** No edits once the operator has decided; a new charter starts instead. */
const TERMINAL = new Set(["accepted", "abandoned"]);

function parseTurns(row: CharterRow): CharterTurn[] {
  try {
    const parsed: unknown = JSON.parse(row.turns);
    return Array.isArray(parsed) ? (parsed as CharterTurn[]) : [];
  } catch {
    return [];
  }
}

function parseDraft(row: CharterRow): unknown {
  if (!row.draft) return null;
  try {
    return JSON.parse(row.draft) as unknown;
  } catch {
    return null;
  }
}

function view(row: CharterRow) {
  return {
    id: row.id,
    thoughtId: row.thoughtId,
    status: row.status,
    questionCount: row.questionCount,
    turns: parseTurns(row),
    draft: parseDraft(row),
    acceptedDirectionId: row.acceptedDirectionId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function resolvedProposalIds(db: Db): Set<string> {
  const ids = new Set<string>();
  for (const e of db.select().from(events).all()) {
    if (e.kind !== "direction.proposal.resolved") continue;
    try {
      const id = (JSON.parse(e.payload) as { proposalEventId?: unknown }).proposalEventId;
      if (typeof id === "string") ids.add(id);
    } catch {
      /* an unreadable resolution resolves nothing */
    }
  }
  return ids;
}

/**
 * Close out the pending proposal this charter produced. Unlike the nightly
 * loop's 30-day cooldown, an edited charter supersedes immediately: the operator
 * has already changed their mind, and a stale intent proposal is worse than none.
 * Accepting and abandoning resolve it too, so the proposals view never shows an
 * intent proposal still pending after the operator decided.
 */
function resolvePending(
  db: Db,
  charterId: string,
  resolution: "accepted" | "rejected" | "superseded",
): number {
  const resolved = resolvedProposalIds(db);
  let count = 0;
  for (const e of db.select().from(events).all()) {
    if (e.kind !== "direction.proposal" || resolved.has(e.id)) continue;
    let proposal: DirectionProposal;
    try {
      proposal = JSON.parse(e.payload) as DirectionProposal;
    } catch {
      continue;
    }
    if (proposal.charterId !== charterId) continue;
    db.insert(events)
      .values({
        id: newId(),
        actor: "system",
        kind: "direction.proposal.resolved",
        payload: JSON.stringify({ proposalEventId: e.id, resolution }),
      })
      .run();
    count += 1;
  }
  return count;
}

export function chartersRouter(db: Db) {
  const app = new Hono();

  const thoughtById = (id: string) => db.select().from(thoughts).where(eq(thoughts.id, id)).get();

  const charterInThought = (thoughtId: string, charterId: string) => {
    const row = db.select().from(charters).where(eq(charters.id, charterId)).get();
    return row && row.thoughtId === thoughtId ? row : undefined;
  };

  // GET /thoughts/:id/charters — newest first, so the panel can open the last one.
  app.get("/:id/charters", (c) => {
    const { id } = c.req.param();
    if (!thoughtById(id)) return c.json({ error: "Not found" }, 404);
    const rows = db
      .select()
      .from(charters)
      .where(eq(charters.thoughtId, id))
      .orderBy(desc(charters.createdAt))
      .all();
    return c.json(rows.map(view));
  });

  app.get("/:id/charters/:charterId", (c) => {
    const { id, charterId } = c.req.param();
    const row = charterInThought(id, charterId);
    if (!row) return c.json({ error: "Not found" }, 404);
    return c.json(view(row));
  });

  // POST /thoughts/:id/charters — only a goal can have one. A seedling that is
  // not yet a goal gets a message naming the requirement, not a silent 404.
  app.post("/:id/charters", (c) => {
    const { id } = c.req.param();
    const thought = thoughtById(id);
    if (!thought) return c.json({ error: "Not found" }, 404);
    if (thought.state !== "goal") {
      return c.json(
        { error: `a charter belongs to a goal; this thought is ${thought.state}` },
        422,
      );
    }

    const now = new Date().toISOString();
    const charterId = newId();
    db.insert(charters)
      .values({
        id: charterId,
        thoughtId: id,
        status: "collecting",
        questionCount: 0,
        turns: "[]",
        createdAt: now,
        updatedAt: now,
      })
      .run();

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "charter.created",
        payload: JSON.stringify({ charterId, thoughtId: id }),
      })
      .run();

    return c.json({ id: charterId, status: "collecting" }, 201);
  });

  // POST /thoughts/:id/charters/:charterId/turns — one turn. The text stays on
  // the row; the event records that a turn happened, never what it said.
  app.post(
    "/:id/charters/:charterId/turns",
    zValidator("json", AddCharterTurnRequestSchema),
    (c) => {
      const { id, charterId } = c.req.param();
      const body = c.req.valid("json");
      const row = charterInThought(id, charterId);
      if (!row) return c.json({ error: "Not found" }, 404);
      if (TERMINAL.has(row.status)) return c.json({ error: `charter is ${row.status}` }, 409);

      const existing = parseTurns(row);
      if (existing.length >= CHARTER_MAX_TURNS) {
        return c.json({ error: "charter is full", max: CHARTER_MAX_TURNS }, 422);
      }

      const isQuestion = body.author === "model" && body.kind === "question";
      if (isQuestion && row.questionCount >= CHARTER_MAX_QUESTIONS) {
        // The prompt also says "three questions", but only this check decides.
        return c.json({ error: "question cap reached", max: CHARTER_MAX_QUESTIONS }, 422);
      }

      // An operator turn after a proposal invalidates it: the draft no longer
      // reflects what was asked for, so the charter goes back to collecting.
      const superseded = row.status === "proposed" ? resolvePending(db, row.id, "superseded") : 0;
      const status = row.status === "proposed" ? "collecting" : row.status;
      const questionCount = row.questionCount + (isQuestion ? 1 : 0);

      db.update(charters)
        .set({
          turns: JSON.stringify([
            ...existing,
            {
              at: new Date().toISOString(),
              author: body.author,
              kind: body.kind,
              text: body.text,
            },
          ]),
          questionCount,
          status,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(charters.id, row.id))
        .run();

      db.insert(events)
        .values({
          id: newId(),
          actor: body.author === "model" ? "system" : "user",
          kind: "charter.turn",
          payload: JSON.stringify({
            charterId: row.id,
            thoughtId: row.thoughtId,
            author: body.author,
            kind: body.kind,
            questionCount,
          }),
        })
        .run();

      return c.json({ ok: true, status, questionCount, superseded });
    },
  );

  // POST /thoughts/:id/charters/:charterId/propose — a drafted Direction. The
  // draft is validated as a Direction config because it is meant to become a
  // file; `autonomy` must still be `observe`, which is the guardrail.
  app.post(
    "/:id/charters/:charterId/propose",
    zValidator("json", ProposeCharterRequestSchema),
    (c) => {
      const { id, charterId } = c.req.param();
      const { draft } = c.req.valid("json");
      const row = charterInThought(id, charterId);
      if (!row) return c.json({ error: "Not found" }, 404);
      if (TERMINAL.has(row.status)) return c.json({ error: `charter is ${row.status}` }, 409);

      if (draft.autonomy !== "observe") {
        return c.json(
          {
            error:
              "a charter proposes a Direction at autonomy: observe; the operator widens it later",
            field: "autonomy",
          },
          422,
        );
      }

      const superseded = resolvePending(db, row.id, "superseded");
      const proposalEventId = newId();
      const proposal: DirectionProposal = {
        kind: "new",
        directionId: null,
        field: "direction",
        currentValue: null,
        proposedValue: draft,
        rationale: `Drafted from goal charter ${row.id}. Intent, not counted evidence.`,
        // Zeros are deliberate: a charter has no decision history behind it, and
        // the proposals view must not present intent as a measured pattern.
        evidence: { total: 0, discarded: 0, sent: 0, overrideRate: 0 },
        source: "charter",
        charterId: row.id,
      };

      db.insert(events)
        .values({
          id: proposalEventId,
          actor: "system",
          kind: "direction.proposal",
          payload: JSON.stringify(proposal),
        })
        .run();

      db.update(charters)
        .set({
          draft: JSON.stringify(draft),
          status: "proposed",
          updatedAt: new Date().toISOString(),
        })
        .where(eq(charters.id, row.id))
        .run();

      db.insert(events)
        .values({
          id: newId(),
          actor: "system",
          kind: "charter.proposed",
          payload: JSON.stringify({
            charterId: row.id,
            thoughtId: row.thoughtId,
            proposalEventId,
            superseded,
          }),
        })
        .run();

      return c.json({ ok: true, status: "proposed", proposalEventId, superseded });
    },
  );

  // POST /thoughts/:id/charters/:charterId/accept — records the decision and
  // hands the draft back. It does not create the Direction: the operator picks
  // the id, and the file is the thing that grants anything.
  app.post("/:id/charters/:charterId/accept", async (c) => {
    const { id, charterId } = c.req.param();
    const row = charterInThought(id, charterId);
    if (!row) return c.json({ error: "Not found" }, 404);
    if (row.status !== "proposed" || !row.draft) {
      return c.json({ error: `charter is ${row.status}` }, 409);
    }

    let acceptedDirectionId: string | null = null;
    try {
      const body: unknown = await c.req.json();
      if (body && typeof body === "object") {
        const candidate = (body as { directionId?: unknown }).directionId;
        if (typeof candidate === "string" && candidate.length > 0) acceptedDirectionId = candidate;
      }
    } catch {
      // No body is fine: accepting is the decision, naming the file is optional.
    }

    resolvePending(db, row.id, "accepted");

    db.update(charters)
      .set({ status: "accepted", acceptedDirectionId, updatedAt: new Date().toISOString() })
      .where(eq(charters.id, row.id))
      .run();

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "charter.accepted",
        payload: JSON.stringify({
          charterId: row.id,
          thoughtId: row.thoughtId,
          directionId: acceptedDirectionId,
        }),
      })
      .run();

    return c.json({ ok: true, status: "accepted", draft: parseDraft(row) });
  });

  // POST /thoughts/:id/charters/:charterId/abandon — the draft is kept on the
  // row; abandoning changes the status, it does not delete the operator's work.
  app.post("/:id/charters/:charterId/abandon", (c) => {
    const { id, charterId } = c.req.param();
    const row = charterInThought(id, charterId);
    if (!row) return c.json({ error: "Not found" }, 404);
    if (TERMINAL.has(row.status)) return c.json({ error: `charter is ${row.status}` }, 409);

    const superseded = resolvePending(db, row.id, "rejected");
    db.update(charters)
      .set({ status: "abandoned", updatedAt: new Date().toISOString() })
      .where(eq(charters.id, row.id))
      .run();

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "charter.abandoned",
        payload: JSON.stringify({ charterId: row.id, thoughtId: row.thoughtId, superseded }),
      })
      .run();

    return c.json({ ok: true, status: "abandoned", superseded });
  });

  return app;
}
