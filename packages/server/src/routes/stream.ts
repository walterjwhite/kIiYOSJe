/**
 * /stream — live tail for other local clients (the knowledge-base extension).
 *
 * Two long-lived responses, both plain Server-Sent Events so a client needs
 * nothing beyond `fetch` and a text decoder:
 *
 *   GET /stream/signals  each signal as it is stored, in insertion order
 *   GET /stream/events   each audit event, as the pipeline writes it
 *
 * Both are read-only and use the same bearer auth as every other route, so a
 * paired device needs only the `read` scope.
 *
 * The cursor is the row's SQLite `rowid`, sent as the SSE `id`. Rowids are
 * assigned on insert and never reused while the database lives (nothing here
 * runs VACUUM, which is the one operation that renumbers them), so "everything
 * after this row" is exact — including several signals that share one
 * `receivedAt`, where ordering by timestamp plus a random UUID could skip one.
 * A client reconnects with the id as `Last-Event-ID` and resumes after it; the
 * timestamp is carried in the id only so it is readable, and `?since=<ISO>`
 * sets a first connection, which is how a new knowledge base backfills.
 * Without either, a stream starts five minutes back: late enough that an
 * in-flight ingest is not missed, short enough that a casual `curl` is not a
 * full history dump.
 *
 * Bodies are included by default, matching `GET /signals`. `?omitBody=1` drops
 * `body`, `htmlBody`, and `transformedSummary` for a metadata-only consumer.
 * On `/stream/events`, `?kindsOnly=1` sends each event's id, kind, and time only,
 * without the payload; the VS Code extension uses it to refresh open panels.
 *
 * Both streams poll their indexed cursor column rather than holding a
 * transaction open: SQLite here is a single local file, and a second writer
 * must never block on a reader. `?interval=<ms>` is clamped to 250–10000; the
 * default of one second keeps a live feed feeling live without busy-looping.
 */

import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { getTableColumns, sql } from "drizzle-orm";
import { events, signals } from "@mind/core";
import type { Db } from "@mind/core";

const MAX_BATCH = 200;
const DEFAULT_INTERVAL_MS = 1_000;
const MIN_INTERVAL_MS = 250;
const MAX_INTERVAL_MS = 10_000;
const DEFAULT_LOOKBACK_MS = 5 * 60_000;
const HEARTBEAT_MS = 15_000;

/** Fields a metadata-only consumer never needs, plus the internal sequence. */
const CONTENT_FIELDS = new Set(["body", "htmlBody", "transformedSummary"]);

interface Cursor {
  at: string;
  /** SQLite rowid of the last row sent; 0 means "start from `at`". */
  seq: number;
}

/** `<ISO>~<rowid>`: readable, and parsable without another column. */
export function formatCursor(at: string, seq: number): string {
  return `${at}~${seq}`;
}

export function parseCursor(raw: string | null | undefined): Cursor | undefined {
  if (!raw) return undefined;
  const split = raw.lastIndexOf("~");
  if (split <= 0) return undefined;

  const at = raw.slice(0, split);
  const seq = Number(raw.slice(split + 1));
  if (Number.isNaN(Date.parse(at)) || !Number.isSafeInteger(seq) || seq < 0) return undefined;
  return { at, seq };
}

function startCursor(header: string | null, since: string | undefined): Cursor {
  const resumed = parseCursor(header);
  if (resumed) return resumed;

  if (since && !Number.isNaN(Date.parse(since))) {
    return { at: new Date(since).toISOString(), seq: 0 };
  }

  return { at: new Date(Date.now() - DEFAULT_LOOKBACK_MS).toISOString(), seq: 0 };
}

function pollInterval(raw: string | undefined): number {
  const given = Number(raw);
  if (!Number.isFinite(given)) return DEFAULT_INTERVAL_MS;
  return Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, Math.round(given)));
}

/** Drops the internal `seq`, and content fields when the client asked for metadata only. */
function project(row: Record<string, unknown>, includeBody: boolean): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row).filter(
      ([key]) => key !== "seq" && (includeBody || !CONTENT_FIELDS.has(key)),
    ),
  );
}

export function streamRouter(db: Db) {
  const app = new Hono();

  app.get("/signals", (c) => {
    const interval = pollInterval(c.req.query("interval"));
    const includeBody = c.req.query("omitBody") !== "1";
    const initial = startCursor(c.req.header("Last-Event-ID") ?? null, c.req.query("since"));
    const heartbeatPolls = Math.max(1, Math.round(HEARTBEAT_MS / interval));

    return streamSSE(c, async (stream) => {
      let closed = false;
      stream.onAbort(() => {
        closed = true;
      });

      let cursor = initial;
      let idlePolls = 0;

      await stream.writeSSE({
        event: "ready",
        retry: 3_000,
        data: JSON.stringify({
          schema: "mind.stream/1",
          stream: "signals",
          cursor: formatCursor(cursor.at, cursor.seq),
        }),
      });

      while (!closed) {
        const rows = db
          .select({ ...getTableColumns(signals), seq: sql<number>`rowid` })
          .from(signals)
          // A resumed cursor means "after this row", regardless of clock skew or
          // import order; a fresh one uses the time window.
          .where(
            cursor.seq > 0
              ? sql`rowid > ${cursor.seq}`
              : sql`${signals.receivedAt} >= ${cursor.at}`,
          )
          .orderBy(sql`rowid`)
          .limit(MAX_BATCH)
          .all();

        for (const row of rows) {
          if (closed) return;
          cursor = { at: row.receivedAt, seq: Number(row.seq) };
          try {
            await stream.writeSSE({
              id: formatCursor(cursor.at, cursor.seq),
              event: "signal",
              data: JSON.stringify(project(row, includeBody)),
            });
          } catch {
            return;
          }
        }

        idlePolls = rows.length > 0 ? 0 : idlePolls + 1;
        if (idlePolls > 0 && idlePolls % heartbeatPolls === 0) {
          try {
            // A comment frame keeps proxies and the client's read timeout honest.
            await stream.write(": ping\n\n");
          } catch {
            return;
          }
        }

        // A full batch means there is more waiting; drain it without sleeping.
        if (rows.length < MAX_BATCH) {
          try {
            await stream.sleep(interval);
          } catch {
            return;
          }
        }
      }
    });
  });

  app.get("/events", (c) => {
    const interval = pollInterval(c.req.query("interval"));
    const kind = c.req.query("kind");
    // For a client that only needs to know something happened (the editor's live
    // refresh): id, kind, and time, no payload.
    const kindsOnly = c.req.query("kindsOnly") === "1";
    const initial = startCursor(c.req.header("Last-Event-ID") ?? null, c.req.query("since"));
    const heartbeatPolls = Math.max(1, Math.round(HEARTBEAT_MS / interval));

    return streamSSE(c, async (stream) => {
      let closed = false;
      stream.onAbort(() => {
        closed = true;
      });

      let cursor = initial;
      let idlePolls = 0;

      await stream.writeSSE({
        event: "ready",
        retry: 3_000,
        data: JSON.stringify({
          schema: "mind.stream/1",
          stream: "events",
          cursor: formatCursor(cursor.at, cursor.seq),
        }),
      });

      while (!closed) {
        const cursorCondition =
          cursor.seq > 0 ? sql`rowid > ${cursor.seq}` : sql`${events.at} >= ${cursor.at}`;
        const rows = db
          .select({ ...getTableColumns(events), seq: sql<number>`rowid` })
          .from(events)
          .where(kind ? sql`${cursorCondition} and ${events.kind} = ${kind}` : cursorCondition)
          .orderBy(sql`rowid`)
          .limit(MAX_BATCH)
          .all();

        for (const row of rows) {
          if (closed) return;
          cursor = { at: row.at, seq: Number(row.seq) };
          try {
            await stream.writeSSE({
              id: formatCursor(cursor.at, cursor.seq),
              event: "audit",
              data: JSON.stringify(
                kindsOnly ? { id: row.id, kind: row.kind, at: row.at } : project(row, true),
              ),
            });
          } catch {
            return;
          }
        }

        idlePolls = rows.length > 0 ? 0 : idlePolls + 1;
        if (idlePolls > 0 && idlePolls % heartbeatPolls === 0) {
          try {
            await stream.write(": ping\n\n");
          } catch {
            return;
          }
        }

        if (rows.length < MAX_BATCH) {
          try {
            await stream.sleep(interval);
          } catch {
            return;
          }
        }
      }
    });
  });

  return app;
}
