/**
 * Demo snapshot — a seeded demo database kept in the repo so the demo opens
 * in seconds instead of after a multi-minute run of real model calls.
 *
 * A snapshot is a normal demo.db, produced by `npm run demo:seed` against a
 * real model and saved with `npm run demo:snapshot`. Nothing in it is
 * authored by hand: every classification and draft in it is what the model
 * produced on the day it was seeded (snapshot.json records which model).
 *
 * Restoring copies the snapshot to the demo's demo.db, then moves every
 * timestamp forward so the data is as old now as it was when it was
 * snapshotted. By default the move is a whole number of weeks, so signals
 * keep the weekday they were seeded on and the Analytics coverage curve keeps
 * the same weekly buckets; `mode: "exact"` moves by the exact elapsed time
 * instead, which keeps the newest signals as fresh as possible but can split
 * a week's signals across two buckets.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const SNAPSHOT_FORMAT = 1;
export const WEEK_SECONDS = 7 * 24 * 60 * 60;

export interface SnapshotMeta {
  format: number;
  /** When the snapshot was taken; timestamps are rebased relative to this. */
  createdAt: string;
  signals: number;
  thoughts: number;
  /** The model that produced the decisions in the snapshot, when known. */
  provider: string | null;
  model: string | null;
}

/** packages/demo-data/snapshot, beside src/ and dist/. */
export function snapshotDir(): string {
  return join(__dirname, "..", "snapshot");
}

export function snapshotPaths(dir: string = snapshotDir()): { db: string; meta: string } {
  return { db: join(dir, "demo.db"), meta: join(dir, "snapshot.json") };
}

export function readSnapshotMeta(dir: string = snapshotDir()): SnapshotMeta | null {
  const { meta } = snapshotPaths(dir);
  if (!existsSync(meta)) return null;
  try {
    const parsed = JSON.parse(readFileSync(meta, "utf8")) as Partial<SnapshotMeta>;
    if (parsed.format !== SNAPSHOT_FORMAT || typeof parsed.createdAt !== "string") return null;
    if (Number.isNaN(Date.parse(parsed.createdAt))) return null;
    return {
      format: parsed.format,
      createdAt: parsed.createdAt,
      signals: parsed.signals ?? 0,
      thoughts: parsed.thoughts ?? 0,
      provider: parsed.provider ?? null,
      model: parsed.model ?? null,
    };
  } catch {
    return null;
  }
}

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function scalar(db: DatabaseSync, sql: string): number {
  const row = db.prepare(sql).get() as Record<string, number> | undefined;
  return row ? (Object.values(row)[0] ?? 0) : 0;
}

/** Pulls `provider:` and the classify model out of an ai.yml, if one is given. */
export function describeAiConfig(path: string | undefined): {
  provider: string | null;
  model: string | null;
} {
  if (!path || !existsSync(path)) return { provider: null, model: null };
  const text = readFileSync(path, "utf8");
  const pick = (key: string): string | null => {
    const m = new RegExp(`^${key}:\\s*["']?([^"'#\\n]+?)["']?\\s*(?:#.*)?$`, "m").exec(text);
    return m?.[1]?.trim() || null;
  };
  return { provider: pick("provider"), model: pick("classifyModel") };
}

/**
 * Writes `<dir>/demo.db` and `<dir>/snapshot.json` from a seeded demo
 * database. The copy is a VACUUM INTO, so it is a single consistent file with
 * no WAL sidecar, even if the server is running.
 */
export function createSnapshot(
  dbPath: string,
  options: {
    dir?: string;
    now?: Date;
    provider?: string | null;
    model?: string | null;
  } = {},
): SnapshotMeta {
  if (!existsSync(dbPath)) {
    throw new Error(`no demo database at ${dbPath} — run \`npm run demo:seed\` first`);
  }
  const dir = options.dir ?? snapshotDir();
  const out = snapshotPaths(dir);
  mkdirSync(dir, { recursive: true });
  for (const suffix of ["", "-wal", "-shm"]) rmSync(`${out.db}${suffix}`, { force: true });

  const source = new DatabaseSync(dbPath, { readOnly: true });
  let signals = 0;
  let thoughts = 0;
  try {
    // A snapshot is committed to the repository: refuse anything that is not
    // synthetic demo data before it can be written.
    const hasDevices = source
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'devices'")
      .get();
    if (hasDevices && scalar(source, "SELECT count(*) FROM devices") > 0) {
      throw new Error(
        "the demo database has paired devices; revoke them and re-seed before taking a snapshot",
      );
    }
    signals = scalar(source, "SELECT count(*) FROM signals");
    thoughts = scalar(source, "SELECT count(*) FROM thoughts");
    source.exec(`VACUUM INTO '${out.db.replaceAll("'", "''")}'`);
  } finally {
    source.close();
  }

  const meta: SnapshotMeta = {
    format: SNAPSHOT_FORMAT,
    createdAt: (options.now ?? new Date()).toISOString(),
    signals,
    thoughts,
    provider: options.provider ?? null,
    model: options.model ?? null,
  };
  writeFileSync(out.meta, `${JSON.stringify(meta, null, 2)}\n`);
  return meta;
}

const ISO_GLOB = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]*";

/**
 * Adds `seconds` to every ISO-8601 timestamp stored in a text column, in
 * every ordinary table. Dates embedded inside JSON columns are left alone.
 * Returns the number of values moved.
 */
export function shiftTimestamps(db: DatabaseSync, seconds: number): number {
  if (seconds === 0) return 0;
  const modifier = `${seconds >= 0 ? "+" : "-"}${Math.abs(seconds).toFixed(3)} seconds`;

  const objects = db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string; sql: string | null }[];
  const virtual = objects.filter((o) => /^\s*CREATE\s+VIRTUAL/i.test(o.sql ?? "")).map((o) => o.name);

  let moved = 0;
  db.exec("BEGIN");
  try {
    for (const { name } of objects) {
      if (name.startsWith("__drizzle")) continue;
      if (virtual.some((v) => name === v || name.startsWith(`${v}_`))) continue;
      const columns = db.prepare(`PRAGMA table_info(${quoteIdent(name)})`).all() as {
        name: string;
        type: string;
      }[];
      for (const column of columns) {
        if (!/TEXT|CHAR|CLOB/i.test(column.type)) continue;
        const c = quoteIdent(column.name);
        const result = db
          .prepare(
            `UPDATE ${quoteIdent(name)} SET ${c} = strftime('%Y-%m-%dT%H:%M:%fZ', ${c}, ?) ` +
              `WHERE ${c} GLOB '${ISO_GLOB}' AND strftime('%s', ${c}) IS NOT NULL`,
          )
          .run(modifier);
        moved += Number(result.changes);
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return moved;
}

export type RestoreResult =
  | { restored: true; shiftedSeconds: number; values: number; meta: SnapshotMeta }
  | { restored: false; reason: "no-snapshot" | "exists" };

/**
 * Copies the snapshot to `dbPath` and rebases its timestamps to now. Does
 * nothing when there is no snapshot, or when `dbPath` already exists and
 * `force` is not set — an existing demo database is never overwritten by
 * accident.
 */
export function restoreSnapshot(
  dbPath: string,
  options: { dir?: string; now?: Date; force?: boolean; mode?: "weeks" | "exact" } = {},
): RestoreResult {
  const dir = options.dir ?? snapshotDir();
  const meta = readSnapshotMeta(dir);
  const source = snapshotPaths(dir).db;
  if (!meta || !existsSync(source)) return { restored: false, reason: "no-snapshot" };
  if (existsSync(dbPath) && !options.force) return { restored: false, reason: "exists" };

  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  for (const suffix of ["", "-wal", "-shm"]) rmSync(`${dbPath}${suffix}`, { force: true });
  copyFileSync(source, dbPath);

  const elapsed = ((options.now ?? new Date()).getTime() - Date.parse(meta.createdAt)) / 1000;
  const shiftedSeconds =
    elapsed <= 0
      ? 0
      : options.mode === "exact"
        ? elapsed
        : Math.round(elapsed / WEEK_SECONDS) * WEEK_SECONDS;

  const db = new DatabaseSync(dbPath);
  try {
    const values = shiftTimestamps(db, shiftedSeconds);
    return { restored: true, shiftedSeconds, values, meta };
  } finally {
    db.close();
  }
}
