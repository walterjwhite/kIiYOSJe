import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, exportBundle, purge, purgePlan } from "./data-lifecycle.js";

const MIGRATIONS_DIR = join(import.meta.dirname, "..", "migrations");

let root: string;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mind-lifecycle-"));
  for (const k of ["MIND_DATA_DIR", "MIND_CONFIG_DIR", "MIND_DB_PATH"]) saved[k] = process.env[k];
  process.env["MIND_DATA_DIR"] = join(root, "data");
  process.env["MIND_CONFIG_DIR"] = join(root, "config");
  delete process.env["MIND_DB_PATH"];
  mkdirSync(join(root, "data"), { recursive: true });
  mkdirSync(join(root, "config"), { recursive: true });
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(root, { recursive: true, force: true });
});

function fileDb(path: string) {
  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  migrate(drizzle(sqlite), { migrationsFolder: MIGRATIONS_DIR });
  return sqlite;
}

describe("exportBundle", () => {
  it("writes every table, private to the operator, without device token hashes", () => {
    const sqlite = fileDb(join(root, "data", "mind.db"));
    sqlite.exec(`
      INSERT INTO signals (id, adapter, external_id, sender, recipients, kind, body, received_at, disposition, dedupe_key)
      VALUES ('s1', 'gmail', 'e1', 'a@example.test', '[]', 'email', 'hello', '2026-11-01T00:00:00.000Z', 'new', 'k1');
      INSERT INTO devices (id, name, kind, token_hash, scopes, paired_at) VALUES ('d1', 'phone', 'android', 'fake-hash-value', '["read"]', '2026-11-01T00:00:00.000Z');
    `);
    const out = join(root, "export.json");
    const result = exportBundle(sqlite, out, new Date("2026-11-26T10:00:00Z"));

    expect(result.tables["signals"]).toBe(1);
    expect(result.tables["devices"]).toBe(1);
    expect(statSync(out).mode & 0o777).toBe(0o600);
    const bundle = JSON.parse(readFileSync(out, "utf8"));
    expect(bundle).toMatchObject({
      format: "mind-export",
      version: 1,
      exportedAt: "2026-11-26T10:00:00.000Z",
    });
    expect(bundle.tables.signals[0]).toMatchObject({ id: "s1", body: "hello" });
    expect(bundle.tables.devices[0]).toMatchObject({ id: "d1", name: "phone" });
    expect(JSON.stringify(bundle)).not.toContain("fake-hash-value");
    expect(Object.keys(bundle.tables)).not.toContain("__drizzle_migrations");
  });

  it("makes an existing file private before writing to it", () => {
    const sqlite = fileDb(join(root, "data", "mind.db"));
    const out = join(root, "old-export.json");
    writeFileSync(out, "stale");
    chmodSync(out, 0o644);
    exportBundle(sqlite, out);
    expect(statSync(out).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(out, "utf8")).format).toBe("mind-export");
  });
});

describe("purgePlan and purge", () => {
  it("removes the database, its WAL files, the status file, and caches, and keeps backups and config", () => {
    const data = join(root, "data");
    for (const f of [
      "mind.db",
      "mind.db-wal",
      "mind.db-shm",
      "status.json",
      "eval-candidates.json",
    ]) {
      writeFileSync(join(data, f), "x");
    }
    mkdirSync(join(data, "audio"));
    mkdirSync(join(data, "backups"));
    writeFileSync(join(root, "config", "token"), "x");

    const plan = purgePlan();
    expect(plan.map((p) => p.replace(`${root}/`, "")).sort()).toEqual(
      [
        "data/audio",
        "data/eval-candidates.json",
        "data/mind.db",
        "data/mind.db-shm",
        "data/mind.db-wal",
        "data/status.json",
      ].sort(),
    );
    purge(plan);
    expect(existsSync(join(data, "mind.db"))).toBe(false);
    expect(existsSync(join(data, "backups"))).toBe(true);
    expect(existsSync(join(root, "config", "token"))).toBe(true);
  });

  it("with all, also removes backups, snapshots, and the config directory", () => {
    mkdirSync(join(root, "data", "backups"));
    mkdirSync(join(root, "data", "snapshots"));
    const plan = purgePlan({ all: true });
    expect(plan).toEqual(
      expect.arrayContaining([
        join(root, "data", "backups"),
        join(root, "data", "snapshots"),
        join(root, "config"),
      ]),
    );
  });
});

describe("closeDb", () => {
  it("folds the WAL into the database and closes it", () => {
    const path = join(root, "data", "mind.db");
    const sqlite = fileDb(path);
    sqlite.exec("INSERT INTO events (id, actor, kind, payload) VALUES ('e1', 'system', 'x', '{}')");
    expect(statSync(`${path}-wal`).size).toBeGreaterThan(0);
    closeDb(sqlite);
    expect(sqlite.open).toBe(false);
    expect(existsSync(`${path}-wal`) ? statSync(`${path}-wal`).size : 0).toBe(0);
    const reopened = new Database(path, { readonly: true });
    expect(reopened.prepare("SELECT count(*) n FROM events").get()).toEqual({ n: 1 });
    reopened.close();
    expect(() => closeDb(sqlite)).not.toThrow();
  });
});
