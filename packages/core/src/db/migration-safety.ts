/**
 * Checks a database against the migrations this build knows, before any is applied.
 *
 *   - A database whose schema is NEWER than this build (it has applied a migration this
 *     build does not have) is refused. Running old code on a newer schema can corrupt
 *     data, so the server stops and says what to do.
 *   - When migrations are PENDING on a database that already holds data, a copy is
 *     written first (`VACUUM INTO`, a consistent snapshot, mode 600). If the copy cannot
 *     be written, nothing is migrated.
 *   - A brand-new database has nothing to protect and gets no copy.
 *
 * Rollback is restoring that copy (`release.md`), not a down-migration.
 */

import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type Database from "better-sqlite3";

interface JournalEntry {
  readonly tag: string;
  readonly when: number;
}

export interface MigrationCheck {
  /** Migrations this build knows. */
  readonly known: number;
  /** Known migrations already applied to the database. */
  readonly applied: number;
  /** Known migrations still to apply. */
  readonly pending: number;
  /** Where the pre-migration copy was written, or null when none was needed. */
  readonly backupPath: string | null;
}

export class SchemaTooNewError extends Error {
  readonly code = "schema_too_new";
  constructor(unknown: number) {
    super(
      `The database has ${unknown} migration${unknown === 1 ? "" : "s"} this version of mind does not know. ` +
        "It was written by a newer version. Install that version, or restore an earlier backup (mind snapshots). " +
        "Nothing was changed.",
    );
    this.name = "SchemaTooNewError";
  }
}

function readJournal(migrationsDir: string): JournalEntry[] {
  const raw: unknown = JSON.parse(
    readFileSync(join(migrationsDir, "meta", "_journal.json"), "utf8"),
  );
  const entries = (raw as { entries?: unknown }).entries;
  return Array.isArray(entries) ? (entries as JournalEntry[]) : [];
}

/** `created_at` of every applied migration, or null when the migrations table does not exist yet. */
function appliedTimestamps(sqlite: Database.Database): number[] | null {
  const table = sqlite
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'",
    )
    .get();
  if (!table) return null;
  return (
    sqlite.prepare("SELECT created_at FROM __drizzle_migrations").all() as Array<{
      created_at: number;
    }>
  ).map((r) => Number(r.created_at));
}

const stamp = (now: Date) => now.toISOString().replace(/[:.]/g, "-");

/** Pre-migration copies kept per `<from>-to-<to>` pair; older ones are pruned after each write. */
const KEEP_PRE_MIGRATION_COPIES = 5;

function prunePreMigrationCopies(backupDir: string, suffix: string): void {
  const matching = readdirSync(backupDir)
    .filter((name) => name.startsWith("pre-migration-") && name.endsWith(suffix))
    .sort();
  for (const name of matching.slice(0, Math.max(0, matching.length - KEEP_PRE_MIGRATION_COPIES))) {
    rmSync(join(backupDir, name), { force: true });
  }
}

/**
 * Throws SchemaTooNewError, or writes a copy and returns what is pending. Call before `migrate`.
 */
export function checkBeforeMigrating(
  sqlite: Database.Database,
  migrationsDir: string,
  backupDir: string,
  now: Date = new Date(),
): MigrationCheck {
  const journal = readJournal(migrationsDir);
  const known = new Set(journal.map((e) => e.when));
  const applied = appliedTimestamps(sqlite);

  const unknown = (applied ?? []).filter((at) => !known.has(at)).length;
  if (unknown > 0) throw new SchemaTooNewError(unknown);

  const appliedKnown = applied === null ? 0 : applied.length;
  const pending = journal.length - appliedKnown;
  const check = { known: journal.length, applied: appliedKnown, pending };

  // Nothing pending, or nothing yet stored: no copy.
  if (pending <= 0 || appliedKnown === 0) return { ...check, backupPath: null };

  if (!existsSync(backupDir)) mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const backupPath = join(
    backupDir,
    `pre-migration-${stamp(now)}-${appliedKnown}-to-${journal.length}.db`,
  );
  try {
    sqlite.prepare("VACUUM INTO ?").run(backupPath);
    chmodSync(backupPath, 0o600);
    try {
      prunePreMigrationCopies(backupDir, `-${appliedKnown}-to-${journal.length}.db`);
    } catch {
      // Housekeeping only: a prune failure must not block the migration.
    }
  } catch (err) {
    throw new Error(
      `Could not write a backup before migrating, so nothing was migrated: ${
        err instanceof Error ? err.message : "unknown error"
      }`,
    );
  }
  return { ...check, backupPath };
}
