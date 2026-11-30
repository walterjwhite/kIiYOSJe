import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { describe, expect, it } from "vitest";
import * as schema from "./schema.js";

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations");

function openMigrated() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return { sqlite, db };
}

function ftsRows(sqlite: InstanceType<typeof Database>, entityId: string) {
  return sqlite
    .prepare("SELECT entity_type, entity_id, title, at, body FROM search_fts WHERE entity_id = ?")
    .all(entityId) as {
    entity_type: string;
    entity_id: string;
    title: string;
    at: string;
    body: string;
  }[];
}

function addSignal(db: ReturnType<typeof openMigrated>["db"], id: string) {
  db.insert(schema.signals)
    .values({
      id,
      adapter: "mail",
      externalId: id,
      sender: "alice@example.test",
      recipients: "[]",
      kind: "email",
      subject: `Subject ${id}`,
      body: `Body of ${id}`,
      receivedAt: "2026-03-10T09:00:00.000Z",
      dedupeKey: id,
    })
    .run();
}

describe("search_fts migration", () => {
  it("creates the FTS table and indexes inserts per entity type", () => {
    const { sqlite, db } = openMigrated();
    addSignal(db, "s1");
    db.insert(schema.thoughts).values({ id: "g1", title: "A goal", state: "goal" }).run();
    db.insert(schema.events)
      .values({
        id: "n1",
        actor: "user",
        kind: "journal.note",
        payload: JSON.stringify({ text: "a note about keyboards" }),
      })
      .run();
    db.insert(schema.events)
      .values({ id: "e1", actor: "system", kind: "signal.filed", payload: "{}" })
      .run();

    expect(ftsRows(sqlite, "s1")).toEqual([
      expect.objectContaining({ entity_type: "signal", title: "Subject s1" }),
    ]);
    expect(ftsRows(sqlite, "g1")).toEqual([
      expect.objectContaining({ entity_type: "goal", title: "A goal" }),
    ]);
    const note = ftsRows(sqlite, "n1");
    expect(note).toHaveLength(1);
    expect(note[0]?.entity_type).toBe("note");
    expect(note[0]?.body).toContain("keyboards");
    // Non-journal events are not indexed.
    expect(ftsRows(sqlite, "e1")).toEqual([]);
  });

  it("re-indexes when a searchable column changes", () => {
    const { sqlite, db } = openMigrated();
    addSignal(db, "s1");
    db.update(schema.signals)
      .set({ subject: "Renamed subject" })
      .where(eq(schema.signals.id, "s1"))
      .run();
    expect(ftsRows(sqlite, "s1")[0]?.title).toBe("Renamed subject");
  });

  it("does not re-index on writes to non-searchable columns", () => {
    const { sqlite, db } = openMigrated();
    addSignal(db, "s1");
    const trigger = sqlite
      .prepare(
        "SELECT sql FROM sqlite_master WHERE type='trigger' AND name='search_fts_signals_au'",
      )
      .get() as { sql: string };
    expect(trigger.sql).toContain("UPDATE OF");
    expect(trigger.sql).toContain("subject");
    expect(trigger.sql).not.toContain("disposition");
    expect(trigger.sql).not.toContain("reviewed_at");
  });

  it("removes the index row on delete", () => {
    const { sqlite, db } = openMigrated();
    addSignal(db, "s1");
    db.delete(schema.signals).where(eq(schema.signals.id, "s1")).run();
    expect(ftsRows(sqlite, "s1")).toEqual([]);
  });

  it("backfills rows that existed before the migration", () => {
    // A database as the previous release left it: every migration but 0023
    // applied by hand, with rows already in it.
    const sqlite = new Database(":memory:");
    sqlite.pragma("foreign_keys = ON");
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((name) => name.endsWith(".sql") && !name.startsWith("0023"))
      .sort();
    for (const name of files) {
      sqlite.exec(
        readFileSync(join(MIGRATIONS_DIR, name), "utf8").replaceAll(
          "--> statement-breakpoint",
          ";",
        ),
      );
    }
    sqlite.exec(
      "INSERT INTO signals (id, adapter, external_id, sender, recipients, kind, subject, body, received_at, dedupe_key) VALUES ('old1','mail','x','bob@example.test','[]','email','Old subject','old body','2026-01-01T00:00:00.000Z','k-old1')",
    );
    sqlite.exec("INSERT INTO thoughts (id, title, state) VALUES ('oldg','Old goal','goal')");
    sqlite.exec(
      "INSERT INTO events (id, actor, kind, payload, at) VALUES ('oldn','user','journal.note','{\"text\":\"old note\"}','2026-01-02T00:00:00.000Z')",
    );
    // Mark every pre-0023 migration applied so migrate() runs only the new one.
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8"),
    ) as { entries: { tag: string; when: number }[] };
    sqlite.exec(
      'CREATE TABLE "__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)',
    );
    const stamp = sqlite.prepare(
      'INSERT INTO "__drizzle_migrations" ("hash", "created_at") VALUES (?, ?)',
    );
    for (const entry of journal.entries) {
      if (!entry.tag.startsWith("0023")) stamp.run(entry.tag, entry.when);
    }

    const db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder: MIGRATIONS_DIR });

    expect(ftsRows(sqlite, "old1")).toEqual([
      expect.objectContaining({ entity_type: "signal", title: "Old subject" }),
    ]);
    expect(ftsRows(sqlite, "oldg")).toEqual([
      expect.objectContaining({ entity_type: "goal", title: "Old goal" }),
    ]);
    expect(ftsRows(sqlite, "oldn")).toEqual([
      expect.objectContaining({ entity_type: "note", body: "old note" }),
    ]);
  });
});
