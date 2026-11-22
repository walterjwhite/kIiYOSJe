import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { charters, signals, thoughts } from "@mind/core";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { describe, expect, it } from "vitest";
import { charterTextForGoal, charterTextForThread } from "./charter-context.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, "..", "..", "core", "migrations");

function openTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return db;
}

type Db = ReturnType<typeof openTestDb>;

function addThought(db: Db, id: string, state: string): void {
  db.insert(thoughts).values({ id, title: id, state }).run();
}

function addCharter(
  db: Db,
  id: string,
  thoughtId: string,
  updatedAt: string,
  turns: Array<{ author: "operator" | "model"; kind: string; text: string }>,
): void {
  db.insert(charters)
    .values({
      id,
      thoughtId,
      status: "collecting",
      turns: JSON.stringify(turns),
      updatedAt,
      createdAt: updatedAt,
    })
    .run();
}

function addSignal(db: Db, id: string, threadId: string | null, thoughtId: string | null): void {
  db.insert(signals)
    .values({
      id,
      adapter: "test",
      externalId: id,
      threadId,
      sender: "alice@example.com",
      recipients: "[]",
      kind: "email",
      body: "hello",
      receivedAt: "2026-11-01T00:00:00.000Z",
      disposition: "promoted",
      thoughtId,
      dedupeKey: `dedupe:${id}`,
    })
    .run();
}

describe("charterTextForGoal", () => {
  it("returns the newest charter's answers, never the model's questions", () => {
    const db = openTestDb();
    addThought(db, "g1", "goal");
    addCharter(db, "c-old", "g1", "2026-11-10T00:00:00.000Z", [
      { author: "operator", kind: "answer", text: "old answer" },
    ]);
    addCharter(db, "c-new", "g1", "2026-11-20T00:00:00.000Z", [
      { author: "model", kind: "question", text: "who reads it?" },
      { author: "operator", kind: "answer", text: "platform engineers" },
    ]);

    const text = charterTextForGoal(db, "g1");
    expect(text).toContain("platform engineers");
    expect(text).not.toContain("old answer");
    expect(text).not.toContain("who reads it?");
    expect(text).toContain("<charter>");
  });

  it("drops a redacted answer instead of sending the retention marker", () => {
    const db = openTestDb();
    addThought(db, "g1", "goal");
    addCharter(db, "c1", "g1", "2026-11-20T00:00:00.000Z", [
      { author: "operator", kind: "answer", text: "[redacted after 7d]" },
    ]);
    expect(charterTextForGoal(db, "g1")).toBe("");
  });

  it("returns nothing for a missing goal or a charter with no answers", () => {
    const db = openTestDb();
    expect(charterTextForGoal(db, null)).toBe("");
    expect(charterTextForGoal(db, "missing")).toBe("");
    addThought(db, "g1", "goal");
    addCharter(db, "c1", "g1", "2026-11-20T00:00:00.000Z", [
      { author: "model", kind: "question", text: "what is the goal?" },
    ]);
    expect(charterTextForGoal(db, "g1")).toBe("");
  });
});

describe("charterTextForThread", () => {
  it("reads the charter of the goal an earlier message in the thread was linked to", () => {
    const db = openTestDb();
    addThought(db, "g1", "goal");
    addCharter(db, "c1", "g1", "2026-11-20T00:00:00.000Z", [
      { author: "operator", kind: "answer", text: "keep it short" },
    ]);
    addSignal(db, "s1", "thread-1", "g1");
    addSignal(db, "s2", "thread-1", null);

    expect(charterTextForThread(db, "thread-1")).toContain("keep it short");
  });

  it("ignores a linked thought that is not a goal", () => {
    const db = openTestDb();
    addThought(db, "t1", "seedling");
    addCharter(db, "c1", "t1", "2026-11-20T00:00:00.000Z", [
      { author: "operator", kind: "answer", text: "not a goal" },
    ]);
    addSignal(db, "s1", "thread-1", "t1");
    expect(charterTextForThread(db, "thread-1")).toBe("");
  });

  it("picks the most recently edited charter when a thread touches two goals", () => {
    const db = openTestDb();
    addThought(db, "g1", "goal");
    addThought(db, "g2", "goal");
    addCharter(db, "c1", "g1", "2026-11-10T00:00:00.000Z", [
      { author: "operator", kind: "answer", text: "older goal answer" },
    ]);
    addCharter(db, "c2", "g2", "2026-11-19T00:00:00.000Z", [
      { author: "operator", kind: "answer", text: "newer goal answer" },
    ]);
    addSignal(db, "s1", "thread-1", "g1");
    addSignal(db, "s2", "thread-1", "g2");

    const text = charterTextForThread(db, "thread-1");
    expect(text).toContain("newer goal answer");
    expect(text).not.toContain("older goal answer");
  });

  it("returns nothing without a thread, or when no message is linked to a goal", () => {
    const db = openTestDb();
    expect(charterTextForThread(db, null)).toBe("");
    addSignal(db, "s1", "thread-1", null);
    expect(charterTextForThread(db, "thread-1")).toBe("");
  });
});
