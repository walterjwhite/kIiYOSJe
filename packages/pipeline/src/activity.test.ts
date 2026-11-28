import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { actions, events, thoughts } from "@mind/core";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  activitySummary,
  activityWeekFile,
  appendActivityForDay,
  ensureActivity,
  listActivityFiles,
} from "./activity.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, "..", "..", "core", "migrations");

function openTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return db;
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mind-activity-"));
});
afterEach(() => {
  // temp dirs are left for the OS to clean, same as other tests
});

function addEvent(
  db: ReturnType<typeof openTestDb>,
  kind: string,
  at: string,
  payload: object = {},
) {
  db.insert(events)
    .values({
      id: `e-${kind}-${at}-${Math.random()}`,
      at,
      actor: "user",
      kind,
      payload: JSON.stringify(payload),
    })
    .run();
}

function addThought(db: ReturnType<typeof openTestDb>, id: string, title: string) {
  db.insert(thoughts).values({ id, title }).run();
}

describe("activityWeekFile", () => {
  it("lays out <yyyy>/<mm>.<Month>/<monday-day>", () => {
    // 2026-11-25 is a Wednesday; its Monday is the 23rd.
    const path = activityWeekFile(dir, new Date(2026, 10, 25, 12));
    expect(path).toBe(join(dir, "2026", "11.November", "23"));
  });

  it("uses the Monday's month even when the day is later in the week", () => {
    // Sunday 2026-11-29 belongs to the week starting Monday 2026-11-23.
    const path = activityWeekFile(dir, new Date(2026, 10, 29, 12));
    expect(path).toBe(join(dir, "2026", "11.November", "23"));
  });
});

describe("appendActivityForDay", () => {
  it("creates the week file with a dated section", () => {
    const db = openTestDb();
    const day = new Date(2026, 10, 24, 15); // a Tuesday
    const r = appendActivityForDay(db, day, dir);
    expect(r.written).toBe(true);
    expect(r.path).toBe(join(dir, "2026", "11.November", "23"));
    const content = readFileSync(r.path, "utf8");
    expect(content).toContain("# Week of 2026-11-23");
    expect(content).toContain("## 2026-11-24");
    expect(content).toContain("No recorded activity");
  });

  it("is idempotent: a second run for the same day changes nothing", () => {
    const db = openTestDb();
    const day = new Date(2026, 10, 24, 15);
    appendActivityForDay(db, day, dir);
    const path = join(dir, "2026", "11.November", "23");
    const before = readFileSync(path, "utf8");
    const again = appendActivityForDay(db, day, dir);
    expect(again.written).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  it("appends a new day below the old one and never touches operator text", () => {
    const db = openTestDb();
    appendActivityForDay(db, new Date(2026, 10, 24, 15), dir);
    const path = join(dir, "2026", "11.November", "23");
    writeFileSync(path, `${readFileSync(path, "utf8")}\nMy own note about Tuesday.\n`);
    appendActivityForDay(db, new Date(2026, 10, 25, 15), dir);
    const content = readFileSync(path, "utf8");
    expect(content).toContain("My own note about Tuesday.");
    expect(content.indexOf("## 2026-11-24")).toBeLessThan(content.indexOf("## 2026-11-25"));
  });
});

describe("ensureActivity", () => {
  it("writes the day that just ended, not today", () => {
    const db = openTestDb();
    // "Now" is Wednesday 2026-11-25 10:00 local; yesterday is the 24th.
    const r = ensureActivity(db, new Date(2026, 10, 25, 10), dir);
    expect(r.written).toBe(true);
    expect(readFileSync(r.path, "utf8")).toContain("## 2026-11-24");
  });
});

describe("activitySummary", () => {
  it("counts goals, signal outcomes, replies, trash moves, and accepted learnings", () => {
    const db = openTestDb();
    addThought(db, "g1", "Book the venue");
    addThought(db, "g2", "Renew passport");
    // Local day 2026-11-24: bounds as ISO instants.
    const start = new Date(2026, 10, 24).toISOString();
    const end = new Date(2026, 10, 25).toISOString();

    addEvent(db, "goal.focused", "2026-11-24T15:00:00.000Z", { goalId: "g1" });
    addEvent(db, "goal.done", "2026-11-24T16:00:00.000Z", { goalId: "g2" });
    addEvent(db, "signal.acknowledged", "2026-11-24T17:00:00.000Z");
    addEvent(db, "signal.acknowledged", "2026-11-24T17:30:00.000Z");
    addEvent(db, "signal.deferred", "2026-11-24T18:00:00.000Z");
    addEvent(db, "signal.trashed", "2026-11-24T18:30:00.000Z");
    addEvent(db, "signal.trash_restored", "2026-11-24T19:00:00.000Z");
    // Yesterday's events must not leak in.
    addEvent(db, "signal.acknowledged", "2026-11-23T17:00:00.000Z");

    db.insert(actions)
      .values({ id: "a1", kind: "reply", payload: "{}", status: "sent", adapter: "test" })
      .run();
    db.insert(actions)
      .values({ id: "a2", kind: "draft", payload: "{}", status: "sent", adapter: "test" })
      .run();
    addEvent(db, "action.sent", "2026-11-24T20:00:00.000Z", { actionId: "a1" });
    addEvent(db, "action.sent", "2026-11-24T20:05:00.000Z", { actionId: "a2" });

    addEvent(db, "direction.proposal", "2026-11-20T00:00:00.000Z", { kind: "learning" });
    // The resolved event refers to the proposal by its event id; find it.
    const proposal = db.select().from(events).where(eq(events.kind, "direction.proposal")).all()[0];
    expect(proposal).toBeDefined();
    addEvent(db, "direction.proposal.resolved", "2026-11-24T21:00:00.000Z", {
      proposalEventId: proposal?.id,
      resolution: "accepted",
    });

    const out = activitySummary(db, start, end);
    expect(out).toContain("1 goal focused (Book the venue)");
    expect(out).toContain("1 goal completed (Renew passport)");
    expect(out).toContain("2 acknowledged");
    expect(out).toContain("1 deferred");
    expect(out).toContain("Replies sent: 1"); // the draft action does not count
    expect(out).toContain("1 moved to Trash");
    expect(out).toContain("1 restored");
    expect(out).toContain("Learnings accepted: 1");
  });

  it("says so plainly when nothing happened", () => {
    const db = openTestDb();
    const out = activitySummary(
      db,
      new Date(2026, 10, 24).toISOString(),
      new Date(2026, 10, 25).toISOString(),
    );
    expect(out).toContain("No recorded activity");
  });
});

describe("listActivityFiles", () => {
  it("lists week files newest first with week and modified time", () => {
    mkdirSync(join(dir, "2026", "10.October"), { recursive: true });
    mkdirSync(join(dir, "2026", "11.November"), { recursive: true });
    writeFileSync(join(dir, "2026", "10.October", "19"), "old\n");
    writeFileSync(join(dir, "2026", "11.November", "23"), "new\n");
    writeFileSync(join(dir, "2026", "11.November", "notaday.txt"), "ignored\n");

    const entries = listActivityFiles(dir);
    expect(entries).toHaveLength(2);
    expect(entries[0]?.week).toBe("2026-11-23");
    expect(entries[0]?.path).toBe(join(dir, "2026", "11.November", "23"));
    expect(entries[0]?.modifiedAt).not.toBeNull();
    expect(entries[1]?.week).toBe("2026-10-19");
  });

  it("returns empty for a missing directory", () => {
    expect(listActivityFiles(join(dir, "nope"))).toEqual([]);
  });
});
