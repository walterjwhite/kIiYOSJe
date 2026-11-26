/**
 * The operator's controls over their data (`privacy-data.md` rule 5; `operations` requirements 5
 * and 7): export everything, purge it, and close the database cleanly.
 *
 *   exportBundle  every table as JSON, to a file only the operator can read. Credentials are not
 *                 in the database; device token hashes and pairing-code hashes are left out all the same.
 *   purgePlan     what `mind purge` deletes: the database and its WAL files, the status file, and
 *                 the caches (rendered audio, fixture candidates). Backups, snapshots, and the
 *                 config directory stay unless `all` is set.
 *   closeDb       checkpoints the WAL, runs PRAGMA optimize, and closes, for a clean shutdown.
 */

import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { backupDir, configDir, dataDir, dbPath, snapshotDir, statusPath } from "./config.js";

/** Bumped when the bundle's shape changes. */
export const EXPORT_FORMAT_VERSION = 1;

/** Columns never exported. */
const OMITTED: Readonly<Record<string, readonly string[]>> = {
  devices: ["token_hash"],
  pairing_codes: ["code_hash"],
};

export interface ExportResult {
  readonly path: string;
  /** Rows per table. */
  readonly tables: Readonly<Record<string, number>>;
}

function userTables(sqlite: Database.Database): string[] {
  return (
    sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%' ORDER BY name",
      )
      .all() as Array<{ name: string }>
  ).map((r) => r.name);
}

export function exportBundle(
  sqlite: Database.Database,
  path: string,
  now = new Date(),
): ExportResult {
  const tables: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  for (const name of userTables(sqlite)) {
    // The name comes from sqlite_master, not from input.
    const rows = sqlite.prepare(`SELECT * FROM "${name.replace(/"/g, '""')}"`).all() as Array<
      Record<string, unknown>
    >;
    const omit = OMITTED[name] ?? [];
    tables[name] = rows.map((row) => {
      const copy = { ...row };
      for (const column of omit) delete copy[column];
      return copy;
    });
    counts[name] = rows.length;
  }
  const bundle = {
    format: "mind-export",
    version: EXPORT_FORMAT_VERSION,
    exportedAt: now.toISOString(),
    note: "Holds your messages and decisions. Keep it private.",
    tables,
  };
  writeFileSync(path, `${JSON.stringify(bundle, null, 2)}\n`, { mode: 0o600 });
  return { path, tables: counts };
}

/** Paths `mind purge` removes, existing ones only. */
export function purgePlan(options: { all?: boolean } = {}): string[] {
  const db = dbPath();
  const data = dataDir();
  const paths = [
    db,
    `${db}-wal`,
    `${db}-shm`,
    statusPath(),
    join(data, "audio"),
    join(data, "eval-candidates.json"),
    join(data, "eval-candidates.real.json"),
  ];
  if (options.all) paths.push(backupDir(), snapshotDir(), configDir());
  return [...new Set(paths)].filter((p) => existsSync(p));
}

export function purge(paths: readonly string[]): void {
  for (const path of paths) rmSync(path, { recursive: true, force: true });
}

/** Folds the WAL into the database, refreshes the query planner's statistics, and closes. */
export function closeDb(sqlite: Database.Database): void {
  if (!sqlite.open) return;
  try {
    sqlite.pragma("wal_checkpoint(TRUNCATE)");
    sqlite.pragma("optimize");
  } finally {
    sqlite.close();
  }
}
