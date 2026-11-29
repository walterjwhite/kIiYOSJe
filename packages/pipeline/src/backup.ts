/**
 * Nightly database backup.
 *
 * Uses better-sqlite3's built-in .backup() which produces a consistent
 * hot-backup without locking reads.
 *
 * Backup files: ~/.data/kIiYOSJe/mind/backups/<db>-YYYY-MM-DD.db, named after
 * the database being served — `mind-<date>.db` for the real database,
 * `demo-<date>.db` for the demo one — so two servers sharing a data
 * directory never overwrite each other's backups. Rotation keeps the 14 most
 * recent files of the same database only.
 */

import { chmodSync, readdirSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { backupDir, dbPath, getRawDb, logger } from "@mind/core";

const KEEP_BACKUPS = 14;
const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * The backup file prefix for the database this process serves: the basename
 * of MIND_DB_PATH minus its `.db` extension (`mind.db` → `mind`,
 * `demo.db` → `demo`). Falls back to `mind` when the name is empty.
 */
export function backupBaseName(): string {
  const base = basename(dbPath()).replace(/\.db$/i, "");
  return base === "" ? "mind" : base;
}

export function startBackupJob(intervalMs = DEFAULT_INTERVAL_MS): NodeJS.Timeout {
  // Run once at startup (catches the case where the server was down at midnight).
  runBackup().catch((err) => logger.error({ err }, "backup: initial run failed"));
  return setInterval(
    () => runBackup().catch((err) => logger.error({ err }, "backup: scheduled run failed")),
    intervalMs,
  );
}

export async function runBackup(): Promise<void> {
  const dir = backupDir();
  const base = backupBaseName();
  const date = new Date().toISOString().slice(0, 10);
  const dest = join(dir, `${base}-${date}.db`);

  try {
    const raw = getRawDb();
    await raw.backup(dest);
    // .backup() creates the file 0644; it holds the same message content as
    // the live database, so match the database's 0600 (migration-safety.ts).
    chmodSync(dest, 0o600);
    logger.info({ dest }, "backup: completed");
  } catch (err) {
    logger.error({ err, dest }, "backup: failed");
    return;
  }

  rotateBackups(dir, base);
}

function rotateBackups(dir: string, base: string): void {
  const prefix = `${base}-`;
  let files: string[];
  try {
    files = readdirSync(dir)
      .filter(
        (f) =>
          f.startsWith(prefix) &&
          f.endsWith(".db") &&
          // Only dated backups rotate; a stray <base>-notes.db is left alone.
          /^\d{4}-\d{2}-\d{2}\.db$/.test(f.slice(prefix.length)),
      )
      .sort(); // lexicographic = chronological for YYYY-MM-DD names
  } catch {
    return;
  }

  while (files.length > KEEP_BACKUPS) {
    const oldest = files.shift()!;
    try {
      unlinkSync(join(dir, oldest));
      logger.debug({ file: oldest }, "backup: rotated old file");
    } catch {
      // Non-fatal — file may have been deleted manually.
    }
  }
}
