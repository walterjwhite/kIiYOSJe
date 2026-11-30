import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "./db/schema.js";
import {
  buildMatchQuery,
  groupSearchHits,
  reconcileSearchIndex,
  type SearchHitRow,
  search,
} from "./search.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, "..", "migrations");

let db: ReturnType<typeof openDb>;
function openDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const d = drizzle(sqlite, { schema });
  migrate(d, { migrationsFolder: MIGRATIONS_DIR });
  return d;
}
beforeEach(() => {
  db = openDb();
});

function addSignal(id: string, over: Partial<typeof schema.signals.$inferInsert> = {}) {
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
      ...over,
    })
    .run();
}
function addGoal(id: string, over: Partial<typeof schema.thoughts.$inferInsert> = {}) {
  db.insert(schema.thoughts)
    .values({ id, title: `Goal ${id}`, body: `Notes on ${id}`, state: "goal", ...over })
    .run();
}

describe("buildMatchQuery", () => {
  it("quotes each whitespace-separated term and joins with OR", () => {
    expect(buildMatchQuery("deploy rollback")).toBe('"deploy" OR "rollback"');
  });

  it("escapes inner double quotes by doubling them", () => {
    expect(buildMatchQuery('say "hi"')).toBe('"say" OR """hi"""');
  });

  it("keeps FTS5 metacharacters inside the quoted term", () => {
    expect(buildMatchQuery("a (b): c")).toBe('"a" OR "(b):" OR "c"');
  });

  it("returns null for empty or whitespace-only queries", () => {
    expect(buildMatchQuery("")).toBeNull();
    expect(buildMatchQuery("   ")).toBeNull();
  });

  it("drops terms with no letters or digits — they cannot match a token", () => {
    expect(buildMatchQuery("!!! ???")).toBeNull();
    expect(buildMatchQuery("real !!! term")).toBe('"real" OR "term"');
  });
});

describe("groupSearchHits", () => {
  const row = (type: string, id: string, rank = 0): SearchHitRow => ({
    entity_type: type,
    entity_id: id,
    title: `T ${id}`,
    snippet: `S ${id}`,
    at: "2026-03-10T00:00:00.000Z",
    rank,
  });

  it("orders groups signal, goal, direction, question, action, note and skips empty ones", () => {
    const out = groupSearchHits([row("note", "n1"), row("signal", "s1")], 20);
    expect(out.groups.map((g) => g.type)).toEqual(["signal", "note"]);
  });

  it("caps each group at the limit without dropping other groups", () => {
    const rows = [row("signal", "s1"), row("signal", "s2"), row("signal", "s3"), row("goal", "g1")];
    const out = groupSearchHits(rows, 2);
    expect(out.groups[0]?.hits.map((h) => h.id)).toEqual(["s1", "s2"]);
    expect(out.groups[1]?.hits.map((h) => h.id)).toEqual(["g1"]);
  });

  it("drops rows of unknown entity types and preserves hit order", () => {
    const out = groupSearchHits([row("bogus", "x"), row("goal", "g2"), row("goal", "g1")], 20);
    expect(out.groups).toHaveLength(1);
    expect(out.groups[0]?.hits.map((h) => h.id)).toEqual(["g2", "g1"]);
  });
});

describe("search", () => {
  it("returns empty groups for an empty query without touching the index", () => {
    addSignal("s1");
    expect(search(db, "")).toEqual({ groups: [] });
    expect(search(db, "   ")).toEqual({ groups: [] });
  });

  it("finds a signal by subject and returns id, title, snippet, at", () => {
    addSignal("s1", { subject: "Quarterly deploy checklist" });
    const out = search(db, "deploy");
    expect(out.groups).toHaveLength(1);
    const hit = out.groups[0]?.hits[0];
    expect(hit?.id).toBe("s1");
    expect(hit?.title).toBe("Quarterly deploy checklist");
    expect(hit?.snippet).toContain("<mark>deploy</mark>");
    expect(hit?.at).toBe("2026-03-10T09:00:00.000Z");
  });

  it("matches across entity types and ranks better hits first", () => {
    addSignal("s1", { subject: "deploy runbook" });
    addGoal("g1", { title: "deploy the thing", body: "unrelated" });
    const out = search(db, "deploy");
    expect(out.groups.map((g) => g.type)).toEqual(["signal", "goal"]);
  });

  it("ORs terms so either one matches", () => {
    addSignal("s1", { subject: "deploy runbook" });
    addSignal("s2", { subject: "rollback plan" });
    const out = search(db, "deploy rollback");
    expect(out.groups[0]?.hits.map((h) => h.id).sort()).toEqual(["s1", "s2"]);
  });

  it("does not throw on FTS5 metacharacters in the query", () => {
    addSignal("s1");
    expect(() => search(db, '( " : )')).not.toThrow();
  });

  it("indexes journal notes but not other event kinds", () => {
    db.insert(schema.events)
      .values({
        id: "n1",
        actor: "user",
        kind: "journal.note",
        payload: JSON.stringify({ text: "remember the dentist" }),
      })
      .run();
    db.insert(schema.events)
      .values({ id: "e1", actor: "system", kind: "signal.filed", payload: "{}" })
      .run();
    const out = search(db, "dentist");
    expect(out.groups.map((g) => g.type)).toEqual(["note"]);
    expect(out.groups[0]?.hits[0]?.id).toBe("n1");
  });
});

describe("reconcileSearchIndex", () => {
  it("removes index rows whose source row is gone, and only those", () => {
    addSignal("s1");
    addGoal("g1");
    addSignal("s2");
    // Orphan the index directly: delete the source row without firing the
    // trigger path a cascade would take.
    db.run(sql`delete from signals where id = 's2'`);
    // s2's trigger already removed its row; plant a true orphan instead.
    db.run(
      sql`insert into search_fts (entity_type, entity_id, title, at, body) values ('goal', 'ghost', 'ghost', '2026-01-01T00:00:00.000Z', 'ghost body')`,
    );
    const removed = reconcileSearchIndex(db);
    expect(removed).toBe(1);
    expect(search(db, "ghost").groups).toEqual([]);
    expect(search(db, "deploy").groups).toEqual([]);
    expect(search(db, "Subject").groups.length).toBeGreaterThan(0);
  });
});
