import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { describe, expect, it } from "vitest";
import * as schema from "./db/schema.js";
import { deleteOrphanThoughts, findOrphanThoughts } from "./orphan-thoughts.js";

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

function openTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  sqlite.exec(`
    INSERT INTO directions (id, name, scope_kind, scope_value, posture, standard, autonomy, confidence_min, enabled, version)
    VALUES ('d', 'd', 'topic', 'x', 'surface', 's', 'observe', 0.5, 1, 1);
  `);
  return { db, sqlite };
}

function thought(sqlite: Database.Database, id: string, over: Record<string, string | null> = {}) {
  const row = {
    state: "active",
    direction_id: "d",
    parent_id: null,
    created_at: "2026-11-23T10:00:00.000Z",
    ...over,
  };
  sqlite
    .prepare(
      "INSERT INTO thoughts (id, title, body, state, direction_id, parent_id, created_at) VALUES (?, 't', 'b', ?, ?, ?, ?)",
    )
    .run(id, row.state, row.direction_id, row.parent_id, row.created_at);
}

describe("orphan Thoughts", () => {
  it("finds only Thoughts nothing refers to, that ingest made", () => {
    const { db, sqlite } = openTestDb();
    thought(sqlite, "orphan-1");
    thought(sqlite, "orphan-2", { created_at: "2026-11-24T10:00:00.000Z", state: "seedling" });

    thought(sqlite, "linked");
    sqlite.exec(`INSERT INTO signals (id, adapter, external_id, sender, recipients, kind, body, received_at, disposition, dedupe_key, thought_id)
      VALUES ('s1', 'a', 'e1', 'x@example.test', '[]', 'email', 'b', '2026-11-23T10:00:00.000Z', 'promoted', 'k1', 'linked')`);
    thought(sqlite, "with-action");
    sqlite.exec(
      `INSERT INTO actions (id, thought_id, kind, payload, status, adapter) VALUES ('a1', 'with-action', 'reply', '{}', 'proposed', 'a')`,
    );
    thought(sqlite, "goal", { state: "goal" });
    thought(sqlite, "closed", { state: "closed" });
    thought(sqlite, "hand-made", { direction_id: null });
    thought(sqlite, "captured");
    sqlite.exec(
      `INSERT INTO events (id, actor, kind, payload) VALUES ('e1', 'user', 'thought.created', '{"thoughtId":"captured"}')`,
    );
    thought(sqlite, "parent", { state: "active" });
    thought(sqlite, "child", { parent_id: "parent" });
    sqlite.exec(`INSERT INTO signals (id, adapter, external_id, sender, recipients, kind, body, received_at, disposition, dedupe_key, thought_id)
      VALUES ('s2', 'a', 'e2', 'x@example.test', '[]', 'email', 'b', '2026-11-23T10:00:00.000Z', 'promoted', 'k2', 'child')`);

    expect(findOrphanThoughts(db)).toEqual({
      count: 2,
      byDay: [
        { day: "2026-11-23", count: 1 },
        { day: "2026-11-24", count: 1 },
      ],
    });
  });

  it("deletes them in batches, keeps everything else, and records how many", () => {
    const { db, sqlite } = openTestDb();
    for (let i = 0; i < 7; i++) thought(sqlite, `orphan-${i}`);
    thought(sqlite, "goal", { state: "goal" });

    expect(deleteOrphanThoughts(db, 3)).toBe(7);
    expect(sqlite.prepare("SELECT id FROM thoughts").all()).toEqual([{ id: "goal" }]);
    expect(findOrphanThoughts(db).count).toBe(0);
    const event = sqlite.prepare("SELECT kind, payload FROM events").get() as {
      kind: string;
      payload: string;
    };
    expect(event).toEqual({ kind: "thoughts.orphans_removed", payload: '{"count":7}' });
    expect(deleteOrphanThoughts(db)).toBe(0);
  });
});

describe("a Thought the operator touched is never an orphan", () => {
  it("keeps a Thought an event names, such as one linked to a signal and then unlinked", () => {
    const { db, sqlite } = openTestDb();
    thought(sqlite, "linked-then-unlinked");
    sqlite.exec(`INSERT INTO events (id, actor, kind, payload) VALUES
      ('e1', 'user', 'signal.thought_linked', '{"signalId":"s9","thoughtId":"linked-then-unlinked","createdThought":true}'),
      ('e2', 'user', 'signal.thought_unlinked', '{"signalId":"s9","thoughtId":"linked-then-unlinked"}')`);
    thought(sqlite, "a-goal-event", { state: "active" });
    sqlite.exec(
      `INSERT INTO events (id, actor, kind, payload) VALUES ('e3', 'user', 'goal.done', '{"goalId":"a-goal-event"}')`,
    );
    thought(sqlite, "orphan");

    expect(findOrphanThoughts(db).count).toBe(1);
    expect(deleteOrphanThoughts(db)).toBe(1);
    expect(sqlite.prepare("SELECT id FROM thoughts ORDER BY id").all()).toEqual([
      { id: "a-goal-event" },
      { id: "linked-then-unlinked" },
    ]);
  });
});
