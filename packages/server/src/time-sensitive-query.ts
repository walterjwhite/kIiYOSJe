/**
 * What is time-sensitive right now: meetings to prepare for, conversations nobody answered, and
 * Thoughts near or past a deadline, minus what the operator dismissed. Shared by the Digest and
 * the spoken summary, so both say the same thing. Reads rows only.
 */

import type { CalendarSnapshot, Db } from "@mind/core";
import { actions, events, goalConversations, meetingSettings, signals, thoughts } from "@mind/core";
import type { TimeSensitiveItem } from "@mind/pipeline";
import {
  dueThoughtItems,
  expiredConversationItems,
  failedSendItems,
  meetingItems,
  sortTimeSensitive,
  THOUGHT_NOW_WINDOW_MS,
} from "@mind/pipeline";
import { and, desc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";

const LIST_LIMIT = 300;
const DAY_MS = 86_400_000;
/** Calendar signals are looked at for this long after they arrive. */
const MEETING_LOOKBACK_DAYS = 45;
/** An expired conversation is offered for this long. */
const CONVERSATION_DAYS = 14;
/** A Thought that missed its deadline is offered for this long. */
const OVERDUE_DAYS = 7;
/** A reply that failed to send is offered for this long. */
const FAILED_SEND_DAYS = 14;
const DISMISS_DAYS = 60;

/** Ids of digest items the operator has dismissed — time-sensitive items and moved-to-Trash entries share the list. */
export function dismissedDigestIds(db: Db, now: Date): Set<string> {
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
/**
 * `calendar` is the calendar adapter's last poll: with it, a meeting that was moved or cancelled
 * is left out (stillOnCalendar in time-sensitive.ts).
 */
export function timeSensitiveItems(
  db: Db,
  now: Date,
  calendar: CalendarSnapshot | null = null,
): TimeSensitiveItem[] {
  const skip = dismissedDigestIds(db, now);
  const iso = (offsetMs: number) => new Date(now.getTime() + offsetMs).toISOString();

  const calendarSignals = db
    .select({
      id: signals.id,
      subject: signals.subject,
      body: signals.body,
      externalId: signals.externalId,
      threadId: signals.threadId,
    })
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

  // Replies that failed, or were interrupted, recently. Without this an automatic send that failed
  // on an absorbed signal shows nowhere.
  const failed = db
    .select({
      actionId: actions.id,
      signalId: actions.signalId,
      subject: signals.subject,
      at: actions.createdAt,
    })
    .from(actions)
    .leftJoin(signals, eq(signals.id, actions.signalId))
    .where(
      and(eq(actions.status, "failed"), gte(actions.createdAt, iso(-FAILED_SEND_DAYS * DAY_MS))),
    )
    .limit(LIST_LIMIT)
    .all();

  return sortTimeSensitive([
    ...failedSendItems(failed),
    ...meetingItems(calendarSignals, now, meetingSettings(), calendar),
    ...expiredConversationItems(expired, now),
    ...dueThoughtItems(
      due.flatMap((t) =>
        t.escalateBy ? [{ id: t.id, title: t.title, escalateBy: t.escalateBy }] : [],
      ),
      now,
    ),
  ]).filter((item) => !skip.has(item.id));
}
