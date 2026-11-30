/**
 * /calendar — the upcoming schedule, read from the ledger.
 *
 * GET /calendar?from=&to=  ISO datetimes; default from=now, to=now+14 days.
 *
 * Reads `kind='event'` signals — the calendar adapter's poll already persists
 * events — and never calls `listEvents` per request. Returns the deduped,
 * merged agenda plus the adapter's last-poll snapshot time for honest
 * staleness. Read-only; spec: .kiro/specs/calendar-view.
 */

import type { CalendarSnapshot, Db } from "@mind/core";
import { meetingSettings, signals } from "@mind/core";
import { type CalendarEventRow, calendarAgenda, type PrepSignalRow } from "@mind/pipeline";
import { and, desc, eq, gte, inArray, ne } from "drizzle-orm";
import { Hono } from "hono";

const DEFAULT_HORIZON_DAYS = 14;
/** Event signals are only useful if received near their start; the poll's own
 *  horizon is 24h, so two days of lookback covers clock skew and restarts. */
const EVENT_LOOKBACK_MS = 2 * 86_400_000;
const LIST_LIMIT = 2000;

export function calendarRouter(db: Db, calendar: () => CalendarSnapshot | null) {
  const app = new Hono();

  app.get("/", (c) => {
    const now = new Date();
    const fromParam = c.req.query("from");
    const toParam = c.req.query("to");
    const from = fromParam === undefined ? now : new Date(fromParam);
    const to =
      toParam === undefined
        ? new Date(now.getTime() + DEFAULT_HORIZON_DAYS * 86_400_000)
        : new Date(toParam);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      return c.json({ error: "from and to must be ISO datetimes" }, 400);
    }
    if (to.getTime() <= from.getTime()) {
      return c.json({ error: "to must be after from" }, 400);
    }

    const eventRows: CalendarEventRow[] = db
      .select({
        id: signals.id,
        subject: signals.subject,
        body: signals.body,
        sender: signals.sender,
        recipients: signals.recipients,
        externalId: signals.externalId,
        threadId: signals.threadId,
      })
      .from(signals)
      .where(
        and(
          eq(signals.kind, "event"),
          gte(signals.receivedAt, new Date(from.getTime() - EVENT_LOOKBACK_MS).toISOString()),
        ),
      )
      .orderBy(desc(signals.receivedAt))
      .limit(LIST_LIMIT)
      .all();

    // Prep candidates: everything that could still need attention. The exact
    // sender match happens in calendarAgenda.
    const candidates: PrepSignalRow[] = db
      .select({
        id: signals.id,
        sender: signals.sender,
        receivedAt: signals.receivedAt,
        disposition: signals.disposition,
      })
      .from(signals)
      .where(
        and(
          ne(signals.kind, "event"),
          inArray(signals.disposition, ["new", "escalated"]),
          gte(signals.receivedAt, new Date(now.getTime() - 30 * 86_400_000).toISOString()),
        ),
      )
      .limit(LIST_LIMIT)
      .all();

    const snapshot = calendar();
    const events = calendarAgenda(eventRows, candidates, now, snapshot, meetingSettings(), {
      from,
      to,
    });
    return c.json({ snapshot: snapshot ? { at: snapshot.at } : null, events });
  });

  return app;
}
