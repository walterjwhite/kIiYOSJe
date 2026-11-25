/**
 * Direction proposals produced by the learning loop (PLAN §12).
 * Proposals live in the events table (kind='direction.proposal').
 * Resolution is recorded as a later event (kind='direction.proposal.resolved'),
 * so the audit log stays append-only.
 *
 * Accepting a proposal updates the database row only. The YAML file under
 * directions/ is the source of truth and is NOT rewritten; the response
 * returns the YAML change the operator must make, otherwise the next
 * SIGHUP reload would silently revert the accepted change.
 */

import type { Db } from "@mind/core";
import {
  DirectionConfigSchema,
  directions,
  events,
  learningSettings,
  learningsDir,
  newId,
} from "@mind/core";
import type { DirectionProposal } from "@mind/pipeline";
import {
  directionYaml,
  isLearningRunning,
  lastLearningRun,
  runLearningCycle,
} from "@mind/pipeline";
import { basename, join } from "node:path";
import { eq } from "drizzle-orm";
import { Hono } from "hono";

interface StoredProposal {
  eventId: string;
  at: string;
  proposal: DirectionProposal;
  status: "pending" | "accepted" | "rejected" | "superseded";
  /** "loop" proposals count decisions; "charter" proposals record operator intent. */
  source: "loop" | "charter";
  yamlChange?: string | null;
  /** When it was accepted, rejected, or superseded; null while pending. */
  resolvedAt: string | null;
}

const APPLICABLE_FIELDS = new Set(["confidenceMin", "autonomy"]);

/** The hand edit that makes an accepted proposal permanent. Null when nothing is applicable. */
function yamlChangeFor(p: DirectionProposal): string | null {
  if (p.kind === "learning") {
    return "Save the drafted note under learnings/ (it opens for you to edit and commit)";
  }
  // A charter draft becomes a file when the operator accepts it and picks an
  // id; there is no one-line YAML edit to hand back from here.
  if (p.field === "direction") {
    return p.source === "charter"
      ? null
      : "Save the drafted Direction as a new file under directions/ (the draft opens for you to review)";
  }
  if (p.kind !== "new" && p.directionId && APPLICABLE_FIELDS.has(p.field)) {
    return `In directions/${p.directionId}.yaml set ${p.field}: ${JSON.stringify(p.proposedValue)}`;
  }
  if (p.kind === "new") {
    return `Create a new direction file with scope: { kind: person, value: "${String(p.proposedValue)}" }`;
  }
  return null;
}

/**
 * A drafted learning as a file for the operator to review: its content and the path it should be
 * saved at, inside the learnings folder. The name is reduced to a plain file name, so a stored
 * suggestion cannot point the editor at a path elsewhere. Nothing is written here.
 */
function learningFileFor(
  p: DirectionProposal,
): { fileName: string; path: string; content: string } | null {
  const v = p.proposedValue;
  if (typeof v !== "object" || v === null) return null;
  const { fileName, content } = v as { fileName?: unknown; content?: unknown };
  if (typeof fileName !== "string" || typeof content !== "string") return null;
  const base = basename(fileName)
    .replace(/^\.+/, "")
    .replace(/\.md$/i, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-");
  const safeName = `${base === "" ? "learning" : base}.md`;
  return { fileName: safeName, path: join(learningsDir(), safeName), content };
}

function loadProposals(db: Db): StoredProposal[] {
  const all = db.select().from(events).all();
  const resolved = new Map<
    string,
    { resolution: "accepted" | "rejected" | "superseded"; at: string }
  >();
  for (const e of all) {
    if (e.kind !== "direction.proposal.resolved") continue;
    const p = JSON.parse(e.payload) as {
      proposalEventId: string;
      resolution: "accepted" | "rejected" | "superseded";
    };
    resolved.set(p.proposalEventId, { resolution: p.resolution, at: e.at });
  }
  return all
    .filter((e) => e.kind === "direction.proposal")
    .map((e): StoredProposal => {
      const proposal = JSON.parse(e.payload) as DirectionProposal;
      const answer = resolved.get(e.id);
      const status = answer?.resolution ?? "pending";
      return {
        eventId: e.id,
        at: e.at,
        proposal,
        status,
        source: proposal.source ?? "loop",
        yamlChange: status === "accepted" ? yamlChangeFor(proposal) : null,
        resolvedAt: answer?.at ?? null,
      };
    });
}

export function proposalsRouter(db: Db) {
  const app = new Hono();

  // GET /proposals?status=pending&days=30
  app.get("/", (c) => {
    const status = c.req.query("status");
    const days = Number(c.req.query("days") ?? 30);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const rows = loadProposals(db).filter((row) => row.at >= since);
    return c.json(status ? rows.filter((r) => r.status === status) : rows);
  });

  // GET /proposals/insights?limit=10 — the AI-generated narratives
  // (learning.insight events) attached to past runs, newest first.
  app.get("/insights", (c) => {
    const limit = Math.min(Number(c.req.query("limit") ?? 10) || 10, 50);
    const rows = db
      .select()
      .from(events)
      .where(eq(events.kind, "learning.insight"))
      .all()
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, limit)
      .map((e) => JSON.parse(e.payload) as { at: string; insight: string; proposalCount: number });
    return c.json(rows);
  });

  // GET /proposals/schedule — when the loop runs on its own and when it last did.
  app.get("/schedule", (c) => {
    return c.json({
      window: learningSettings(),
      lastRun: lastLearningRun(db),
      lastScheduledRun: lastLearningRun(db, "schedule"),
      running: isLearningRunning(),
    });
  });

  // GET /proposals/:id — one suggestion for its details view: the stored
  // proposal and its answer, the learning run that made it (found by time: a
  // run writes its proposals between its start and its own event) with that
  // run's AI explanation, and the Direction as it is now. Registered after the
  // fixed GET paths above so they are not read as ids.
  app.get("/:id", (c) => {
    const { id } = c.req.param();
    const stored = loadProposals(db).find((p) => p.eventId === id);
    if (!stored) return c.json({ error: "Not found" }, 404);

    const runs = db
      .select()
      .from(events)
      .where(eq(events.kind, "learning.run"))
      .all()
      .map((e) => ({
        end: e.at,
        ...(JSON.parse(e.payload) as { at: string; trigger: string; durationMs?: number }),
      }));
    const run = runs.find((r) => r.at <= stored.at && stored.at <= r.end) ?? null;
    const insight = run
      ? (db
          .select()
          .from(events)
          .where(eq(events.kind, "learning.insight"))
          .all()
          .map((e) => JSON.parse(e.payload) as { at: string; insight: string })
          .find((i) => i.at === run.at)?.insight ?? null)
      : null;

    const dirId = stored.proposal.directionId;
    const dir = dirId
      ? db.select().from(directions).where(eq(directions.id, dirId)).get()
      : undefined;

    return c.json({
      ...stored,
      run: run
        ? { at: run.at, trigger: run.trigger, durationMs: run.durationMs ?? null, insight }
        : null,
      direction: dir
        ? {
            id: dir.id,
            name: dir.name,
            autonomy: dir.autonomy,
            confidenceMin: dir.confidenceMin,
            enabled: dir.enabled,
          }
        : null,
    });
  });

  // POST /proposals/run — generate proposals now instead of waiting for the
  // nightly window. Same function the scheduler uses (learning-cycle.ts): the
  // rule-based loop decides every proposed value; the model only adds a
  // plain-language insight, skipped quietly if no provider is configured.
  app.post("/run", async (c) => {
    if (isLearningRunning()) return c.json({ error: "The learning loop is already running" }, 409);
    const { proposals, insight } = await runLearningCycle(db, "manual");
    return c.json({ proposals, insight });
  });

  // POST /proposals/:id/accept
  app.post("/:id/accept", (c) => {
    const { id } = c.req.param();
    const stored = loadProposals(db).find((p) => p.eventId === id);
    if (!stored) return c.json({ error: "Not found" }, 404);
    if (stored.status !== "pending") return c.json({ error: `Already ${stored.status}` }, 409);

    const p = stored.proposal;
    const yamlChange = yamlChangeFor(p);

    if (p.kind !== "new" && p.directionId && APPLICABLE_FIELDS.has(p.field)) {
      db.update(directions)
        .set({ [p.field]: p.proposedValue, updatedAt: new Date().toISOString() })
        .where(eq(directions.id, p.directionId))
        .run();
    }

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "direction.proposal.resolved",
        payload: JSON.stringify({ proposalEventId: id, resolution: "accepted" }),
      })
      .run();

    // A drafted Direction comes back as file text for the operator to review and
    // save. Nothing is written here, and a draft never enables a send.
    const draft = p.field === "direction" ? DirectionConfigSchema.safeParse(p.proposedValue) : null;
    return c.json({
      ok: true,
      yamlChange,
      directionYaml: draft?.success ? directionYaml(draft.data) : null,
      learningFile: p.kind === "learning" ? learningFileFor(p) : null,
    });
  });

  // POST /proposals/:id/reject
  app.post("/:id/reject", (c) => {
    const { id } = c.req.param();
    const stored = loadProposals(db).find((p) => p.eventId === id);
    if (!stored) return c.json({ error: "Not found" }, 404);
    if (stored.status !== "pending") return c.json({ error: `Already ${stored.status}` }, 409);

    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "direction.proposal.resolved",
        payload: JSON.stringify({ proposalEventId: id, resolution: "rejected" }),
      })
      .run();

    return c.json({ ok: true });
  });

  return app;
}
