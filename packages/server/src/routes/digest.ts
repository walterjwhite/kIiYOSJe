/**
 * /digest — what was filed instead of reaching the Queue, read once a day.
 *
 * GET  /digest              unread filed signals, grouped (For you, news, adverts), and
 *                           `timeSensitive`: meetings to prepare for, conversations nobody
 *                           answered, and Thoughts past or near a deadline, most pressing first
 * POST /digest/dismiss      hide time-sensitive items you have dealt with (by item id)
 * POST /digest/read         mark items (or all unread) as read
 * POST /digest/:id/unfile   move a filed signal into the Queue as a Thought
 * POST /digest/summarize    summarize up to 10 items with the configured model
 *
 * Pulled, never pushed. Nothing here is removed: reading marks `reviewedAt`.
 * See `.kiro/specs/focus-and-triage`.
 */

import { zValidator } from "@hono/zod-validator";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import {
  aiConfigured,
  digestPreferences,
  events,
  goalConversations,
  meetingSettings,
  newId,
  signals,
  thoughts,
} from "@mind/core";
import type { Db } from "@mind/core";
import {
  buildDigest,
  dueThoughtItems,
  expiredConversationItems,
  meetingItems,
  sortTimeSensitive,
  summarizeForDigest,
  THOUGHT_NOW_WINDOW_MS,
} from "@mind/pipeline";
import type { TimeSensitiveItem } from "@mind/pipeline";

/** Most items one request lists or summarizes. */
const LIST_LIMIT = 300;
const SUMMARY_LIMIT = 10;

export interface DigestDeps {
  readonly summarize: typeof summarizeForDigest;
  /** The clock, so tests can fix the time. */
  readonly now?: () => Date;
}

const DAY_MS = 86_400_000;
/** Calendar signals are looked at for this long after they arrive. */
const MEETING_LOOKBACK_DAYS = 45;
/** An expired conversation is offered for this long. */
const CONVERSATION_DAYS = 14;
/** A Thought that missed its deadline is offered for this long. */
const OVERDUE_DAYS = 7;
const DISMISS_DAYS = 60;
const DISMISS_LIMIT = 50;

const IdsSchema = z.object({ ids: z.array(z.string()).max(LIST_LIMIT).optional() });
const DismissSchema = z.object({
  ids: z.array(z.string().min(1).max(120)).min(1).max(DISMISS_LIMIT),
});

function unread(db: Db) {
  return db
    .select()
    .from(signals)
    .where(and(eq(signals.disposition, "filed"), isNull(signals.reviewedAt)))
    .orderBy(desc(signals.receivedAt))
    .limit(LIST_LIMIT)
    .all();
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

/** Ids of time-sensitive items the operator has dismissed. */
function dismissed(db: Db, now: Date): Set<string> {
  const since = new Date(now.getTime() - DISMISS_DAYS * DAY_MS).toISOString();
  const ids = new Set<string>();
  for (const row of db
    .select({ payload: events.payload })
    .from(events)
    .where(and(eq(events.kind, "digest.dismissed"), gte(events.at, since)))
    .all()) {
    try {
      const id = (JSON.parse(row.payload) as { itemId?: unknown }).itemId;
      if (typeof id === "string") ids.add(id);
    } catch {
      /* an unreadable row dismisses nothing */
    }
  }
  return ids;
}

/** Meetings to prepare for, conversations nobody answered, and Thoughts near a deadline. */
function timeSensitive(db: Db, now: Date): TimeSensitiveItem[] {
  const skip = dismissed(db, now);
  const iso = (offsetMs: number) => new Date(now.getTime() + offsetMs).toISOString();

  const calendar = db
    .select({ id: signals.id, subject: signals.subject, body: signals.body })
    .from(signals)
    .where(
      and(eq(signals.kind, "event"), gte(signals.receivedAt, iso(-MEETING_LOOKBACK_DAYS * DAY_MS))),
    )
    .orderBy(desc(signals.receivedAt))
    .limit(LIST_LIMIT)
    .all();

  const expired = db
    .select({
      id: goalConversations.id,
      thoughtId: goalConversations.thoughtId,
      goalTitle: thoughts.title,
      counterpart: goalConversations.counterpart,
      lastMessageAt: goalConversations.lastMessageAt,
      expiredAt: goalConversations.updatedAt,
    })
    .from(goalConversations)
    .innerJoin(thoughts, eq(thoughts.id, goalConversations.thoughtId))
    .where(
      and(
        eq(goalConversations.state, "expired"),
        gte(goalConversations.updatedAt, iso(-CONVERSATION_DAYS * DAY_MS)),
      ),
    )
    .limit(LIST_LIMIT)
    .all();

  const due = db
    .select({ id: thoughts.id, title: thoughts.title, escalateBy: thoughts.escalateBy })
    .from(thoughts)
    .where(
      and(
        inArray(thoughts.state, ["seedling", "active", "disputed"]),
        isNotNull(thoughts.escalateBy),
        gte(thoughts.escalateBy, iso(-OVERDUE_DAYS * DAY_MS)),
        lte(thoughts.escalateBy, iso(THOUGHT_NOW_WINDOW_MS)),
      ),
    )
    .limit(LIST_LIMIT)
    .all();

  return sortTimeSensitive([
    ...meetingItems(calendar, now, meetingSettings()),
    ...expiredConversationItems(expired, now),
    ...dueThoughtItems(
      due.flatMap((t) =>
        t.escalateBy ? [{ id: t.id, title: t.title, escalateBy: t.escalateBy }] : [],
      ),
      now,
    ),
  ]).filter((item) => !skip.has(item.id));
}

function record(db: Db, kind: string, payload: Record<string, unknown>): void {
  db.insert(events)
    .values({ id: newId(), actor: "user", kind, payload: JSON.stringify(payload) })
    .run();
}

export function digestRouter(db: Db, deps: DigestDeps = { summarize: summarizeForDigest }) {
  const app = new Hono();
  const clock = deps.now ?? (() => new Date());

  app.get("/", (c) => {
    return c.json({
      ...buildDigest(unread(db).map(toDigestSignal), digestPreferences()),
      timeSensitive: timeSensitive(db, clock()),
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
