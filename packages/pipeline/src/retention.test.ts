import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { actions, charters, events, signals, thoughts } from "@mind/core";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runRetention } from "./retention.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, "..", "..", "core", "migrations");

function openTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return db;
}

function insertSignal(
  db: ReturnType<typeof openTestDb>,
  id: string,
  body: string,
  receivedAt: Date,
) {
  db.insert(signals)
    .values({
      id,
      adapter: "test",
      externalId: id,
      threadId: null,
      sender: "alice@example.com",
      recipients: JSON.stringify(["me@example.com"]),
      kind: "message",
      body,
      receivedAt: receivedAt.toISOString(),
      urgencyHint: null,
      disposition: "new",
      dedupeKey: `test:${id}`,
    })
    .run();
}

function insertCharter(
  db: ReturnType<typeof openTestDb>,
  id: string,
  updatedAt: Date,
  turns: unknown[],
  draft: unknown = { name: "a draft the operator never accepted" },
) {
  const thoughtId = `t-${id}`;
  db.insert(thoughts).values({ id: thoughtId, title: "Goal" }).run();
  db.insert(charters)
    .values({
      id,
      thoughtId,
      status: "proposed",
      turns: JSON.stringify(turns),
      draft: draft === null ? null : JSON.stringify(draft),
      createdAt: updatedAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
    })
    .run();
}

// Default retention is 30 days via MIND_RETENTION_DAYS env, but we override.
const RETENTION_DAYS = 7;

describe("runRetention", () => {
  beforeEach(() => {
    process.env["MIND_RETENTION_DAYS"] = String(RETENTION_DAYS);
  });

  afterEach(() => {
    delete process.env["MIND_RETENTION_DAYS"];
  });

  it("redacts signal body when signal is older than the retention window", () => {
    const db = openTestDb();
    const old = new Date(Date.now() - (RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000);
    insertSignal(db, "s-old", "original body", old);

    runRetention(db);

    const row = db.select().from(signals).all()[0];
    expect(row?.body).toBe(`[redacted after ${RETENTION_DAYS}d]`);
  });

  it("leaves signal body untouched when signal is within the retention window", () => {
    const db = openTestDb();
    const recent = new Date(Date.now() - (RETENTION_DAYS - 1) * 24 * 60 * 60 * 1000);
    insertSignal(db, "s-new", "keep me", recent);

    runRetention(db);

    const row = db.select().from(signals).all()[0];
    expect(row?.body).toBe("keep me");
  });

  it("does not double-redact a signal that is already redacted", () => {
    const db = openTestDb();
    const old = new Date(Date.now() - (RETENTION_DAYS + 2) * 24 * 60 * 60 * 1000);
    const alreadyRedacted = `[redacted after ${RETENTION_DAYS}d]`;
    insertSignal(db, "s-already", alreadyRedacted, old);

    runRetention(db);

    // Body must remain exactly the same string — no double-redact.
    const row = db.select().from(signals).all()[0];
    expect(row?.body).toBe(alreadyRedacted);

    // And no event should have been written (count = 0 means nothing done).
    const evs = db.select().from(events).all();
    expect(evs).toHaveLength(0);
  });

  it("writes an event row with the correct redacted count", () => {
    const db = openTestDb();
    const old = new Date(Date.now() - (RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000);
    insertSignal(db, "s-1", "body one", old);
    insertSignal(db, "s-2", "body two", old);

    runRetention(db);

    const evs = db.select().from(events).all();
    expect(evs).toHaveLength(1);
    const payload = JSON.parse(evs[0]!.payload) as { count: number };
    expect(payload.count).toBe(2);
    expect(evs[0]?.kind).toBe("signals.redacted");
    expect(evs[0]?.actor).toBe("system");
  });
});

describe("charter retention", () => {
  // The env hook in the block above belongs to that describe only, so set it here too.
  beforeEach(() => {
    process.env["MIND_RETENTION_DAYS"] = String(RETENTION_DAYS);
  });

  afterEach(() => {
    delete process.env["MIND_RETENTION_DAYS"];
  });

  const marker = `[redacted after ${RETENTION_DAYS}d]`;
  const old = () => new Date(Date.now() - (RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000);

  it("redacts stale turns and drops the draft, keeping the row and its authors", () => {
    const db = openTestDb();
    insertCharter(db, "c-old", old(), [
      { at: "2020-01-01T00:00:00Z", author: "operator", kind: "answer", text: "secret intent" },
      { at: "2020-01-01T00:01:00Z", author: "model", kind: "question", text: "who reads it?" },
    ]);

    runRetention(db);

    const row = db.select().from(charters).all()[0];
    const turns = JSON.parse(row?.turns ?? "[]") as {
      author: string;
      kind: string;
      text: string;
    }[];
    expect(turns.map((t) => t.text)).toEqual([marker, marker]);
    expect(turns.map((t) => t.author)).toEqual(["operator", "model"]);
    expect(row?.draft).toBeNull();

    const event = db
      .select()
      .from(events)
      .all()
      .find((e) => e.kind === "charters.redacted");
    expect(event?.actor).toBe("system");
    expect(JSON.parse(event?.payload ?? "{}")).toEqual({ count: 1 });
  });

  it("leaves a charter inside the window alone", () => {
    const db = openTestDb();
    const recent = new Date(Date.now() - (RETENTION_DAYS - 1) * 24 * 60 * 60 * 1000);
    insertCharter(db, "c-new", recent, [
      { at: recent.toISOString(), author: "operator", kind: "answer", text: "keep me" },
    ]);

    runRetention(db);

    const row = db.select().from(charters).all()[0];
    expect(row?.turns).toContain("keep me");
    expect(row?.draft).not.toBeNull();
    expect(db.select().from(events).all()).toHaveLength(0);
  });

  it("does not redact an already-redacted charter twice", () => {
    const db = openTestDb();
    insertCharter(
      db,
      "c-done",
      old(),
      [{ at: "2020-01-01T00:00:00Z", author: "operator", kind: "answer", text: marker }],
      null,
    );

    runRetention(db);

    expect(db.select().from(events).all()).toHaveLength(0);
  });
});

describe("runRetention: the first draft kept for learning from corrections", () => {
  beforeEach(() => {
    process.env["MIND_RETENTION_DAYS"] = String(RETENTION_DAYS);
  });

  afterEach(() => {
    delete process.env["MIND_RETENTION_DAYS"];
  });

  const at = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const insertAction = (db: ReturnType<typeof openTestDb>, id: string, createdAt: string) =>
    db
      .insert(actions)
      .values({
        id,
        kind: "reply",
        payload: JSON.stringify({ body: "Edited text" }),
        status: "sent",
        adapter: "test",
        originalBody: "What mind first drafted",
        createdAt,
      })
      .run();

  it("replaces the original draft with the marker once it is past the window, and keeps the action", () => {
    const db = openTestDb();
    insertAction(db, "a-old", at(RETENTION_DAYS + 1));
    insertAction(db, "a-new", at(1));

    runRetention(db);

    const rows = new Map(
      db
        .select()
        .from(actions)
        .all()
        .map((a) => [a.id, a]),
    );
    expect(rows.get("a-old")?.originalBody).toBe(`[redacted after ${RETENTION_DAYS}d]`);
    expect(rows.get("a-old")?.status).toBe("sent");
    expect(rows.get("a-new")?.originalBody).toBe("What mind first drafted");
  });

  it("keeps an edited, still-waiting draft marked as edited, so it still needs a new approval", () => {
    const db = openTestDb();
    db.insert(actions)
      .values({
        id: "a-waiting",
        kind: "reply",
        payload: JSON.stringify({ body: "Edited text" }),
        status: "proposed",
        adapter: "test",
        originalBody: "What mind first drafted",
        createdAt: at(RETENTION_DAYS + 10),
      })
      .run();
    runRetention(db);
    runRetention(db);
    const row = db.select().from(actions).all()[0];
    expect(row?.originalBody).not.toBeNull();
    expect(row?.originalBody).not.toContain("What mind first drafted");
  });
});
