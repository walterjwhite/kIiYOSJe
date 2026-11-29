import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, describe, expect, it } from "vitest";
import { checkBeforeMigrating, SchemaTooNewError } from "./migration-safety.js";

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations");

const temp: string[] = [];
afterEach(() => {
  for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "mind-mig-"));
  temp.push(dir);
  return dir;
};

interface Journal {
  entries: Array<{ idx: number; tag: string; when: number }>;
}

/** A migrations folder holding only the first `count` migrations. */
function partialDir(count: number): string {
  const dir = tempDir();
  mkdirSync(join(dir, "meta"));
  const journal = JSON.parse(
    readFileSync(join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8"),
  ) as Journal;
  const entries = journal.entries.slice(0, count);
  for (const e of entries) cpSync(join(MIGRATIONS_DIR, `${e.tag}.sql`), join(dir, `${e.tag}.sql`));
  writeFileSync(join(dir, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }));
  return dir;
}

const total = (
  JSON.parse(readFileSync(join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8")) as Journal
).entries.length;

function databaseAt(file: string, migrationsDir: string): Database.Database {
  const sqlite = new Database(file);
  migrate(drizzle(sqlite), { migrationsFolder: migrationsDir });
  return sqlite;
}

describe("checkBeforeMigrating", () => {
  it("gives a brand-new database no copy", () => {
    const dir = tempDir();
    const sqlite = new Database(join(dir, "new.db"));
    const check = checkBeforeMigrating(sqlite, MIGRATIONS_DIR, join(dir, "backups"));
    expect(check).toMatchObject({ applied: 0, pending: total, backupPath: null });
    expect(existsSync(join(dir, "backups"))).toBe(false);
  });

  it("does nothing to a database that is up to date", () => {
    const dir = tempDir();
    const sqlite = databaseAt(join(dir, "db.db"), MIGRATIONS_DIR);
    const check = checkBeforeMigrating(sqlite, MIGRATIONS_DIR, join(dir, "backups"));
    expect(check).toMatchObject({ applied: total, pending: 0, backupPath: null });
  });

  it("copies a database that has data before pending migrations, readable and private", () => {
    const dir = tempDir();
    const sqlite = databaseAt(join(dir, "old.db"), partialDir(total - 2));
    sqlite.exec(
      `INSERT INTO signals (id, adapter, external_id, sender, recipients, kind, body, received_at, disposition, dedupe_key)
       VALUES ('s1', 'gmail', 'e1', 'a@example.test', '[]', 'email', 'hello', '2026-11-01T00:00:00.000Z', 'new', 'k1')`,
    );

    const backups = join(dir, "backups");
    const check = checkBeforeMigrating(
      sqlite,
      MIGRATIONS_DIR,
      backups,
      new Date("2026-11-25T10:00:00Z"),
    );
    expect(check).toMatchObject({ applied: total - 2, pending: 2 });
    expect(check.backupPath).not.toBeNull();
    expect(check.backupPath).toContain(`${total - 2}-to-${total}`);

    const path = check.backupPath ?? "";
    expect(readdirSync(backups)).toHaveLength(1);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    // The copy is a database with the row in it, at the old schema.
    const copy = new Database(path, { readonly: true });
    expect(copy.prepare("SELECT body FROM signals WHERE id = 's1'").get()).toEqual({
      body: "hello",
    });
    copy.close();
    // The live database was not touched.
    expect(
      (sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n,
    ).toBe(total - 2);
  });

  it("refuses a database whose schema is newer than this build, and changes nothing", () => {
    const dir = tempDir();
    const file = join(dir, "future.db");
    const sqlite = databaseAt(file, MIGRATIONS_DIR);
    const before = readFileSync(file);

    expect(() => checkBeforeMigrating(sqlite, partialDir(total - 3), join(dir, "backups"))).toThrow(
      SchemaTooNewError,
    );
    expect(() => checkBeforeMigrating(sqlite, partialDir(total - 3), join(dir, "backups"))).toThrow(
      /does not know/,
    );
    expect(existsSync(join(dir, "backups"))).toBe(false);
    sqlite.close();
    expect(readFileSync(file).equals(before)).toBe(true);
  });

  it("keeps only the newest few copies per migration pair", () => {
    const dir = tempDir();
    const sqlite = databaseAt(join(dir, "old.db"), partialDir(total - 1));
    const backups = join(dir, "backups");
    mkdirSync(backups);
    const suffix = `-${total - 1}-to-${total}.db`;
    for (let i = 1; i <= 6; i++) {
      writeFileSync(
        join(backups, `pre-migration-2026-01-0${i}T00-00-00-000Z${suffix}`),
        "old copy",
      );
    }
    // Decoys: a different migration pair and a non-backup name must survive.
    writeFileSync(
      join(backups, `pre-migration-2026-01-01T00-00-00-000Z-${total - 2}-to-${total}.db`),
      "other pair",
    );
    writeFileSync(join(backups, "mind-2026-01-01.db"), "nightly");

    const check = checkBeforeMigrating(
      sqlite,
      MIGRATIONS_DIR,
      backups,
      new Date("2026-11-25T10:00:00Z"),
    );
    expect(check.backupPath).not.toBeNull();

    const kept = readdirSync(backups).filter((f) => f.endsWith(suffix));
    expect(kept).toHaveLength(5);
    expect(kept).toContain(`pre-migration-2026-11-25T10-00-00-000Z${suffix}`);
    // The two oldest were pruned; the rest of the pair and the decoys remain.
    expect(kept).not.toContain(`pre-migration-2026-01-01T00-00-00-000Z${suffix}`);
    expect(kept).not.toContain(`pre-migration-2026-01-02T00-00-00-000Z${suffix}`);
    expect(readdirSync(backups)).toContain(
      `pre-migration-2026-01-01T00-00-00-000Z-${total - 2}-to-${total}.db`,
    );
    expect(readdirSync(backups)).toContain("mind-2026-01-01.db");
  });

  it("migrates nothing when the copy cannot be written", () => {
    const dir = tempDir();
    const sqlite = databaseAt(join(dir, "old.db"), partialDir(total - 1));
    // A file where the backup folder should be.
    const blocker = join(dir, "backups");
    writeFileSync(blocker, "not a folder");
    expect(() => checkBeforeMigrating(sqlite, MIGRATIONS_DIR, blocker)).toThrow();
    expect(
      (sqlite.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number }).n,
    ).toBe(total - 1);
  });
});
