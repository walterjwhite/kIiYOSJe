/**
 * Opens (or creates) the SQLite database and runs pending migrations.
 * Returns the drizzle client. Call once at startup.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { backupDir, dbPath, ensureDirs } from "../config.js";
import { logger } from "../logger.js";
import { checkBeforeMigrating } from "./migration-safety.js";
import * as schema from "./schema.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, "..", "..", "migrations");

export type Db = ReturnType<typeof buildDb>;

// Keep the raw better-sqlite3 instance so backup can call .backup() directly.
let _sqlite: InstanceType<typeof Database> | undefined;

function buildDb(path: string) {
  const sqlite = new Database(path, { fileMustExist: false });
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("synchronous = NORMAL");
  // Wait up to 5 s for a lock instead of failing at once when another connection (a CLI
  // command, a snapshot) holds it.
  sqlite.pragma("busy_timeout = 5000");
  _sqlite = sqlite;
  return drizzle(sqlite, { schema });
}

/**
 * SQLite cannot turn foreign_keys off inside a transaction, and the migrator
 * wraps every migration in one. Rebuilding a table therefore has to flip the
 * pragma on the connection before BEGIN — the 12-step ALTER procedure.
 */
function runMigrations(db: Db): void {
  const sqlite = getRawDb();
  // Refuses a schema newer than this build, and copies the database first when
  // migrations are pending on one that holds data (migration-safety.ts).
  const check = checkBeforeMigrating(sqlite, MIGRATIONS_DIR, backupDir());
  if (check.pending > 0) {
    logger.info(
      {
        applied: check.applied,
        pending: check.pending,
        backup: check.backupPath !== null ? "written" : "none needed (new database)",
      },
      "applying database migrations",
    );
  }
  sqlite.pragma("foreign_keys = OFF");
  try {
    migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  } finally {
    sqlite.pragma("foreign_keys = ON");
  }
}

let _db: Db | undefined;

export function getDb(): Db {
  if (!_db) {
    throw new Error("Database not initialised. Call openDb() first.");
  }
  return _db;
}

export function openDb(path?: string): Db {
  ensureDirs();
  const p = path ?? dbPath();
  _db = buildDb(p);
  runMigrations(_db);
  return _db;
}

/** Returns the raw better-sqlite3 Database instance for backup operations. */
export function getRawDb(): InstanceType<typeof Database> {
  if (!_sqlite) throw new Error("Database not initialised. Call openDb() first.");
  return _sqlite;
}

/** For tests: open an in-memory database without running migrations from disk. */
export function openMemoryDb(): Db {
  _db = buildDb(":memory:");
  return _db;
}
