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

import { closeSync, existsSync, fchmodSync, openSync, rmSync, writeSync } from "node:fs";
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

/**
 * Written row by row, so a large database is never held in memory or in one string. The file is
 * created readable by the operator only, and an existing file is set to that mode before writing.
 */
export function exportBundle(
  sqlite: Database.Database,
  path: string,
  now = new Date(),
): ExportResult {
  const counts: Record<string, number> = {};
  const fd = openSync(path, "w", 0o600);
  try {
    fchmodSync(fd, 0o600);
    const write = (s: string) => writeSync(fd, s);
    write(
      `{\n  "format": "mind-export",\n  "version": ${EXPORT_FORMAT_VERSION},\n  "exportedAt": ${JSON.stringify(
        now.toISOString(),
      )},\n  "note": "Holds your messages and decisions. Keep it private.",\n  "tables": {`,
    );
    userTables(sqlite).forEach((name, ti) => {
      // The name comes from sqlite_master, not from input.
      const statement = sqlite.prepare(`SELECT * FROM "${name.replace(/"/g, '""')}"`);
      const omit = OMITTED[name] ?? [];
      write(`${ti === 0 ? "" : ","}\n    ${JSON.stringify(name)}: [`);
      let n = 0;
      for (const row of statement.iterate() as Iterable<Record<string, unknown>>) {
        for (const column of omit) delete row[column];
        write(`${n === 0 ? "" : ","}\n      ${JSON.stringify(row)}`);
        n += 1;
      }
      write(n === 0 ? "]" : "\n    ]");
      counts[name] = n;
    });
    write("\n  }\n}\n");
  } finally {
    closeSync(fd);
  }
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
