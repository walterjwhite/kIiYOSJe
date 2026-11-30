import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  WEEK_SECONDS,
  createSnapshot,
  describeAiConfig,
  readSnapshotMeta,
  restoreSnapshot,
  shiftTimestamps,
} from "./snapshot.js";

const DAY = 24 * 60 * 60 * 1000;
let root: string;

function seedDb(path: string, devices = 0): void {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE signals (id TEXT PRIMARY KEY, body TEXT NOT NULL, received_at TEXT NOT NULL, reply_received_at TEXT);
    CREATE TABLE thoughts (id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL, escalate_by TEXT);
    CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE events (id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL);
    INSERT INTO signals VALUES ('s1', 'Lunch at 2024-01-01T10:00?', '2026-11-20T10:00:00.000Z', NULL);
    INSERT INTO signals VALUES ('s2', 'hello', '2026-11-27T08:30:00.500Z', '2026-11-27T09:00:00.000Z');
    INSERT INTO thoughts VALUES ('t1', 'Decide', '2026-11-27T08:31:00.000Z', NULL);
    INSERT INTO events VALUES ('e1', 'x', '{"at":"2026-11-27T08:31:00.000Z"}');
  `);
  for (let i = 0; i < devices; i++) db.exec(`INSERT INTO devices VALUES ('d${i}', 'phone')`);
  db.close();
}

function one(path: string, sql: string): unknown {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return Object.values((db.prepare(sql).get() ?? {}) as Record<string, unknown>)[0];
  } finally {
    db.close();
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "demo-snapshot-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("createSnapshot", () => {
  it("writes a consistent copy and its metadata", () => {
    const src = join(root, "demo.db");
    seedDb(src);
    const dir = join(root, "snap");
    const meta = createSnapshot(src, {
      dir,
      now: new Date("2026-11-29T12:00:00Z"),
      provider: "cerebras",
      model: "qwen-3.8-27b",
    });
    expect(meta.signals).toBe(2);
    expect(meta.thoughts).toBe(1);
    expect(readSnapshotMeta(dir)?.model).toBe("qwen-3.8-27b");
    expect(one(join(dir, "demo.db"), "SELECT count(*) FROM signals")).toBe(2);
    expect(existsSync(join(dir, "demo.db-wal"))).toBe(false);
  });

  it("refuses a database with paired devices", () => {
    const src = join(root, "demo.db");
    seedDb(src, 1);
    expect(() => createSnapshot(src, { dir: join(root, "snap") })).toThrow(/paired devices/);
  });

  it("refuses a missing database", () => {
    expect(() => createSnapshot(join(root, "nope.db"), { dir: root })).toThrow(/demo:seed/);
  });
});

describe("restoreSnapshot", () => {
  const taken = new Date("2026-11-29T12:00:00Z");

  function snapshot(): string {
    seedDb(join(root, "demo.db"));
    const dir = join(root, "snap");
    createSnapshot(join(root, "demo.db"), { dir, now: taken });
    return dir;
  }

  it("moves timestamps by whole weeks by default", () => {
    const dir = snapshot();
    const target = join(root, "restored", "demo.db");
    const now = new Date(taken.getTime() + 15 * DAY); // 15 days later → 2 weeks
    const result = restoreSnapshot(target, { dir, now });
    expect(result.restored).toBe(true);
    if (!result.restored) return;
    expect(result.shiftedSeconds).toBe(2 * WEEK_SECONDS);
    expect(one(target, "SELECT received_at FROM signals WHERE id = 's1'")).toBe(
      "2026-12-04T10:00:00.000Z",
    );
    expect(one(target, "SELECT received_at FROM signals WHERE id = 's2'")).toBe(
      "2026-12-11T08:30:00.500Z",
    );
    expect(one(target, "SELECT reply_received_at FROM signals WHERE id = 's1'")).toBeNull();
    expect(one(target, "SELECT created_at FROM thoughts")).toBe("2026-12-11T08:31:00.000Z");
  });

  it("moves by the exact elapsed time in exact mode", () => {
    const dir = snapshot();
    const target = join(root, "restored", "demo.db");
    const now = new Date(taken.getTime() + 3 * DAY);
    const result = restoreSnapshot(target, { dir, now, mode: "exact" });
    expect(result.restored && result.shiftedSeconds).toBe(3 * 24 * 60 * 60);
    expect(one(target, "SELECT received_at FROM signals WHERE id = 's2'")).toBe(
      "2026-11-30T08:30:00.500Z",
    );
  });

  it("leaves text that merely mentions a date, and JSON payloads, alone", () => {
    const dir = snapshot();
    const target = join(root, "restored", "demo.db");
    restoreSnapshot(target, { dir, now: new Date(taken.getTime() + 8 * DAY) });
    expect(one(target, "SELECT body FROM signals WHERE id = 's1'")).toBe("Lunch at 2024-01-01T10:00?");
    expect(one(target, "SELECT payload FROM events")).toBe('{"at":"2026-11-27T08:31:00.000Z"}');
  });

  it("does not overwrite an existing demo database unless forced", () => {
    const dir = snapshot();
    const target = join(root, "existing.db");
    seedDb(target);
    const now = new Date(taken.getTime() + 8 * DAY);
    expect(restoreSnapshot(target, { dir, now })).toEqual({ restored: false, reason: "exists" });
    expect(one(target, "SELECT received_at FROM signals WHERE id = 's1'")).toBe(
      "2026-11-20T10:00:00.000Z",
    );
    expect(restoreSnapshot(target, { dir, now, force: true }).restored).toBe(true);
  });

  it("reports when there is no snapshot", () => {
    expect(restoreSnapshot(join(root, "x.db"), { dir: join(root, "none") })).toEqual({
      restored: false,
      reason: "no-snapshot",
    });
  });
});

describe("shiftTimestamps", () => {
  it("is a no-op for zero", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE t (a TEXT); INSERT INTO t VALUES ('2026-01-01T00:00:00.000Z')");
    expect(shiftTimestamps(db, 0)).toBe(0);
    db.close();
  });
});

describe("describeAiConfig", () => {
  it("reads provider and classify model, and tolerates a missing file", () => {
    expect(describeAiConfig(undefined)).toEqual({ provider: null, model: null });
    expect(describeAiConfig(join(root, "absent.yml"))).toEqual({ provider: null, model: null });
    const yml = join(root, "ai.yml");
    writeFileSync(yml, '# comment\nprovider: "cerebras"\nclassifyModel: "qwen-3.8-27b" # fast\ndraftModel: "x"\n');
    expect(describeAiConfig(yml)).toEqual({ provider: "cerebras", model: "qwen-3.8-27b" });
  });
});
