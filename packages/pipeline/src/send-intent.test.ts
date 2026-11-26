import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { actions, events } from "@mind/core";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { describe, expect, it } from "vitest";
import {
  claimSend,
  markSendFailed,
  markSent,
  recoverInterruptedSends,
  releaseSend,
  sendIdempotencyKey,
} from "./send-intent.js";

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

function openTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return db;
}
type TestDb = ReturnType<typeof openTestDb>;

function seed(db: TestDb, id = "a1", status = "proposed") {
  db.insert(actions).values({ id, kind: "reply", payload: "{}", status, adapter: "test" }).run();
}
const statusOf = (db: TestDb, id = "a1") =>
  db.select().from(actions).where(eq(actions.id, id)).get()?.status;
const kinds = (db: TestDb) =>
  db
    .select()
    .from(events)
    .all()
    .map((e) => e.kind);

describe("claimSend", () => {
  it("moves a proposed action to sending and records the intent first", () => {
    const db = openTestDb();
    seed(db);
    const claim = claimSend(db, "a1", "user", { adapter: "test" });
    expect(claim).toEqual({ key: "mind-send-a1" });
    expect(statusOf(db)).toBe("sending");

    const [event] = db.select().from(events).all();
    expect(event).toMatchObject({ kind: "action.send_intent", actor: "user" });
    expect(JSON.parse(event?.payload ?? "{}")).toEqual({
      actionId: "a1",
      idempotencyKey: sendIdempotencyKey("a1"),
      adapter: "test",
    });
  });

  it("gives the right to send to only one of two callers", () => {
    const db = openTestDb();
    seed(db);
    expect(claimSend(db, "a1", "user")).not.toBeNull();
    expect(claimSend(db, "a1", "system")).toBeNull();
    expect(kinds(db)).toEqual(["action.send_intent"]);
  });

  it("refuses an action that is sent, failed, discarded, or unknown", () => {
    const db = openTestDb();
    for (const status of ["sent", "failed", "discarded", "dismissed"]) {
      seed(db, status, status);
      expect(claimSend(db, status, "user")).toBeNull();
      expect(statusOf(db, status)).toBe(status);
    }
    expect(claimSend(db, "missing", "user")).toBeNull();
    expect(kinds(db)).toEqual([]);
  });
});

describe("what follows a claim", () => {
  it("marks sent with the time", () => {
    const db = openTestDb();
    seed(db);
    claimSend(db, "a1", "user");
    markSent(db, "a1", "2026-11-25T10:00:00.000Z");
    const row = db.select().from(actions).get();
    expect(row).toMatchObject({ status: "sent", sentAt: "2026-11-25T10:00:00.000Z" });
  });

  it("marks failed, which no send path accepts", () => {
    const db = openTestDb();
    seed(db);
    claimSend(db, "a1", "user");
    markSendFailed(db, "a1");
    expect(statusOf(db)).toBe("failed");
    expect(claimSend(db, "a1", "user")).toBeNull();
  });

  it("can release a claim back to the Queue", () => {
    const db = openTestDb();
    seed(db);
    claimSend(db, "a1", "system");
    releaseSend(db, "a1");
    expect(statusOf(db)).toBe("proposed");
    expect(claimSend(db, "a1", "user")).not.toBeNull();
  });

  it("does not change an action that was never claimed", () => {
    const db = openTestDb();
    seed(db);
    markSent(db, "a1", "2026-11-25T10:00:00.000Z");
    markSendFailed(db, "a1");
    releaseSend(db, "a1");
    expect(statusOf(db)).toBe("proposed");
  });
});

describe("recoverInterruptedSends (a crash between the claim and the answer)", () => {
  it("marks each interrupted send failed, with an event that says to check the provider", () => {
    const db = openTestDb();
    seed(db, "a1");
    seed(db, "a2");
    seed(db, "a3", "sent");
    claimSend(db, "a1", "user");
    claimSend(db, "a2", "system");
    // The process dies here. A new one starts.

    expect(recoverInterruptedSends(db)).toBe(2);
    expect(statusOf(db, "a1")).toBe("failed");
    expect(statusOf(db, "a2")).toBe("failed");
    expect(statusOf(db, "a3")).toBe("sent");

    const interrupted = db
      .select()
      .from(events)
      .all()
      .filter((e) => e.kind === "action.send_interrupted");
    expect(interrupted).toHaveLength(2);
    expect(interrupted[0]?.payload).toContain("Sent folder");
  });

  it("never sends again by itself: a recovered action cannot be claimed", () => {
    const db = openTestDb();
    seed(db);
    claimSend(db, "a1", "user");
    recoverInterruptedSends(db);
    expect(claimSend(db, "a1", "user")).toBeNull();
  });

  it("does nothing when nothing was interrupted, and is safe to run twice", () => {
    const db = openTestDb();
    seed(db);
    expect(recoverInterruptedSends(db)).toBe(0);
    claimSend(db, "a1", "user");
    expect(recoverInterruptedSends(db)).toBe(1);
    expect(recoverInterruptedSends(db)).toBe(0);
  });
});
