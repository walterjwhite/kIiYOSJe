/**
 * /digest — what was filed instead of reaching the Queue, read once a day.
 *
 * GET  /digest              unread filed signals, grouped (For you, news, adverts),
 *                           `timeSensitive`: meetings to prepare for, conversations nobody
 *                           answered, and Thoughts past or near a deadline, most pressing first,
 *                           and `newSignals`: signals that arrived for a Later goal,
 *                           `suggestions`: senders you keep pulling out, with an
 *                           unsubscribe link when the message carried one
 * POST /digest/dismiss      hide time-sensitive items you have dealt with (by item id)
 * POST /digest/read         mark items (or all unread) as read
 * POST /digest/:id/unfile   move a filed signal into the Queue as a Thought
 * POST /digest/summarize    summarize up to 10 items with the configured model
 *
 * Pulled, never pushed. Nothing here is removed: reading marks `reviewedAt`.
 * See `.kiro/specs/focus-and-triage`.
 */

import { zValidator } from "@hono/zod-validator";
import type { CalendarSnapshot, Db } from "@mind/core";
import {
  aiConfigured,
  digestPreferences,
  events,
  focusSettings,
  type GoalFacts,
  newId,
  resurfaceReasons,
  signals,
  thoughts,
} from "@mind/core";
import { buildDigest, senderFatigue, summarizeForDigest } from "@mind/pipeline";
import { and, count, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { type SignalWindow, signalWindow } from "../signal-window.js";
import { timeSensitiveItems } from "../time-sensitive-query.js";

/** Most items one request lists or summarizes. */
const LIST_LIMIT = 300;
const SUMMARY_LIMIT = 10;

export interface DigestDeps {
  readonly summarize: typeof summarizeForDigest;
  /** The clock, so tests can fix the time. */
  readonly now?: () => Date;
  /** The calendar adapter's last poll, to leave out moved and cancelled meetings. */
  readonly calendar?: () => CalendarSnapshot | null;
}

const DISMISS_LIMIT = 50;

const IdsSchema = z.object({ ids: z.array(z.string()).max(LIST_LIMIT).optional() });
const DismissSchema = z.object({
  ids: z.array(z.string().min(1).max(120)).min(1).max(DISMISS_LIMIT),
});

/** Conditions shared by the filed list and its uncapped count. */
function unreadConditions(window: SignalWindow | null) {
  const conditions = [eq(signals.disposition, "filed"), isNull(signals.reviewedAt)] as const;
  return and(
    ...conditions,
    ...(window?.since ? [gte(signals.receivedAt, window.since)] : []),
    ...(window?.until ? [lte(signals.receivedAt, window.until)] : []),
  );
}

function unread(db: Db, window: SignalWindow | null = null) {
  return db
    .select()
    .from(signals)
    .where(unreadConditions(window))
    .orderBy(desc(signals.receivedAt))
    .limit(LIST_LIMIT)
    .all();
}

/** How many unread filed signals the window holds, ignoring the list cap. */
function unreadTotal(db: Db, window: SignalWindow | null): number {
  return db.select({ n: count() }).from(signals).where(unreadConditions(window)).get()?.n ?? 0;
}

const toDigestSignal = (r: typeof signals.$inferSelect) => ({
  id: r.id,
  sender: r.sender,
  subject: r.subject,
  body: r.body,
  category: r.category,
  receivedAt: r.receivedAt,
  summary: r.transformedSummary,
});

/** A signal that arrived for a Later goal, with the goal it belongs to. No body: the detail panel has it. */
export interface GoalSignal {
  id: string;
  adapter: string;
  account: string | null;
  sender: string;
  subject: string | null;
  summary: string | null;
  receivedAt: string;
  goalId: string;
  goalTitle: string;
}

/** Most goal signals one digest lists. */
const GOAL_SIGNAL_LIMIT = 100;

/**
 * The signals behind "a new signal arrived" on the Queue: every signal linked to
 * a Later goal that came in after the operator last touched that goal — the same
 * rule `resurfaceReasons` uses for `new_signal`, per signal rather than only the
 * newest. Only goals currently resurfacing for that reason are listed.
 */
function newGoalSignals(db: Db, now: Date, window: SignalWindow | null = null): GoalSignal[] {
  const goalRows = db.select().from(thoughts).where(eq(thoughts.state, "goal")).all();
  const later = goalRows.filter((g) => g.focusedAt === null);
  if (later.length === 0) return [];

  const last = new Map<string, string>();
  for (const r of db
    .select({ id: signals.thoughtId, at: sql<string>`max(${signals.receivedAt})` })
    .from(signals)
    .where(
      inArray(
        signals.thoughtId,
        later.map((g) => g.id),
      ),
    )
    .groupBy(signals.thoughtId)
    .all()) {
    if (r.id) last.set(r.id, r.at);
  }

  const deadlineDays = focusSettings().deadlineDays;
  const look = new Map<string, (typeof later)[number]>();
  for (const g of later) {
    const facts: GoalFacts = {
      id: g.id,
      focusedAt: g.focusedAt,
      updatedAt: g.updatedAt,
      reviewAt: g.reviewAt,
      escalateBy: g.escalateBy,
      lastSignalAt: last.get(g.id) ?? null,
    };
    if (resurfaceReasons(facts, now, deadlineDays).includes("new_signal")) look.set(g.id, g);
  }
  if (look.size === 0) return [];

  const out: GoalSignal[] = [];
  const rows = db
    .select()
    .from(signals)
    .where(
      and(
        inArray(signals.thoughtId, [...look.keys()]),
        ...(window?.since ? [gte(signals.receivedAt, window.since)] : []),
        ...(window?.until ? [lte(signals.receivedAt, window.until)] : []),
      ),
    )
    .orderBy(desc(signals.receivedAt))
    .limit(500)
    .all();
  for (const s of rows) {
    const goal = s.thoughtId === null ? undefined : look.get(s.thoughtId);
    if (!goal) continue;
    const touched = Date.parse(goal.updatedAt);
    if (!Number.isNaN(touched) && Date.parse(s.receivedAt) <= touched) continue;
    out.push({
      id: s.id,
      adapter: s.adapter,
      account: s.account,
      sender: s.sender,
      subject: s.subject,
      summary: s.transformedSummary,
      receivedAt: s.receivedAt,
      goalId: goal.id,
      goalTitle: goal.title,
    });
    if (out.length >= GOAL_SIGNAL_LIMIT) break;
  }
  return out;
}

function record(db: Db, kind: string, payload: Record<string, unknown>): void {
  db.insert(events)
    .values({ id: newId(), actor: "user", kind, payload: JSON.stringify(payload) })
    .run();
}

export function digestRouter(db: Db, deps: DigestDeps = { summarize: summarizeForDigest }) {
  const app = new Hono();
  const clock = deps.now ?? (() => new Date());

  // GET /digest?range=1h|4h|12h|today|7d|30d|all&since=<ISO>&until=<ISO> — the
  // same window semantics as GET /signals. No parameters means no window: the
  // digest shows every unread filed signal, exactly as before. The window
  // applies to the signal-derived sections (Filed and New signals);
  // time-sensitive items and moved mail are not signals and are unaffected.
  app.get("/", (c) => {
    const prefs = digestPreferences();
    const window = signalWindow({
      range: c.req.query("range"),
      since: c.req.query("since"),
      until: c.req.query("until"),
    });
    return c.json({
      ...buildDigest(unread(db, window).map(toDigestSignal), prefs),
      // Unread filed signals in the window before the list cap, so the UI can
      // say "showing newest 300 of N" instead of silently dropping the backlog.
      filedTotal: unreadTotal(db, window),
      timeSensitive: timeSensitiveItems(db, clock(), deps.calendar?.() ?? null),
      newSignals: newGoalSignals(db, clock(), window),
      // Advisory only: senders the operator keeps pulling out of the digest.
      suggestions: senderFatigue(db, prefs, clock()),
    });
  });

  // Hides items you have dealt with. Nothing is deleted: the meeting, conversation, or Thought is untouched.
  app.post("/dismiss", zValidator("json", DismissSchema), (c) => {
    const { ids } = c.req.valid("json");
    for (const itemId of ids) record(db, "digest.dismissed", { itemId });
    return c.json({ ok: true, count: ids.length });
  });

  app.post("/read", zValidator("json", IdsSchema), (c) => {
    const { ids } = c.req.valid("json");
    const targets = ids
      ? db
          .select({ id: signals.id })
          .from(signals)
          .where(
            and(
              inArray(signals.id, ids),
              eq(signals.disposition, "filed"),
              isNull(signals.reviewedAt),
            ),
          )
          .all()
      : unread(db);
    const now = new Date().toISOString();
    for (const t of targets) {
      db.update(signals).set({ reviewedAt: now }).where(eq(signals.id, t.id)).run();
    }
    record(db, "digest.read", { count: targets.length });
    return c.json({ ok: true, count: targets.length });
  });

  app.post("/:id/unfile", (c) => {
    const { id } = c.req.param();
    const row = db.select().from(signals).where(eq(signals.id, id)).get();
    if (!row || row.disposition !== "filed") return c.json({ error: "Not a filed signal" }, 404);

    const thoughtId = newId();
    db.insert(thoughts)
      .values({
        id: thoughtId,
        title: row.subject?.trim() || `Signal from ${row.sender}`,
        body: row.body,
        state: "active",
        directionId: row.directionId,
      })
      .run();
    db.update(signals)
      .set({ disposition: "escalated", thoughtId, reviewedAt: new Date().toISOString() })
      .where(eq(signals.id, id))
      .run();
    record(db, "signal.unfiled", { signalId: id, thoughtId });
    return c.json({ ok: true, thoughtId });
  });

  app.post("/summarize", zValidator("json", IdsSchema), async (c) => {
    if (!aiConfigured()) {
      return c.json({ summarized: 0, reason: "No model is configured." });
    }
    const { ids } = c.req.valid("json");
    const prefs = digestPreferences();
    const wanted = ids ? new Set(ids) : null;
    const digest = buildDigest(unread(db).map(toDigestSignal), prefs);
    // By default: the items the operator said they care about, news and newsletters only.
    const candidates = (
      wanted ? [...digest.forYou, ...digest.news, ...digest.adverts] : digest.forYou
    )
      .filter((i) => (wanted ? wanted.has(i.id) : i.category !== "advert"))
      .filter((i) => i.summary === null)
      .slice(0, SUMMARY_LIMIT);

    let summarized = 0;
    for (const item of candidates) {
      const row = db.select().from(signals).where(eq(signals.id, item.id)).get();
      if (!row) continue;
      const text = await deps.summarize({
        body: row.body,
        subject: row.subject,
        interests: prefs.interests,
      });
      if (text === null) continue;
      // The original body stays; this is only what the digest shows by default.
      db.update(signals).set({ transformedSummary: text }).where(eq(signals.id, item.id)).run();
      summarized++;
    }
    record(db, "digest.summarized", { requested: candidates.length, summarized });
    return c.json({ summarized, requested: candidates.length });
  });

  return app;
}
