import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

process.env["MIND_TEST_TOKEN"] = "test-token";

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

beforeEach(() => {
  process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-blocks-config-"));
  process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-blocks-data-"));
});

function setup() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return { db, app: buildApp(db, new AdapterRegistry()) };
}
const headers = () => ({
  Authorization: `Bearer ${auth.getToken()}`,
  "Content-Type": "application/json",
});
type Setup = ReturnType<typeof setup>;

function addGoal(
  db: Setup["db"],
  id: string,
  over: Partial<typeof schema.thoughts.$inferInsert> = {},
) {
  db.insert(schema.thoughts)
    .values({ id, title: `Goal ${id}`, body: "", state: "goal", ...over })
    .run();
}

function blocksOf(db: Setup["db"], thoughtId: string) {
  return db
    .select()
    .from(schema.timeBlocks)
    .where(eq(schema.timeBlocks.thoughtId, thoughtId))
    .all();
}

const START = "2026-12-01T09:00:00.000Z";
const END = "2026-12-01T11:00:00.000Z";

describe("time blocks", () => {
  it("creates, lists, and deletes a block on an open goal", async () => {
    const { db, app } = setup();
    addGoal(db, "g1");

    const created = await app.request("/thoughts/g1/blocks", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ startsAt: START, endsAt: END, note: "billing migration" }),
    });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect(id).toBeTruthy();

    const listed = await app.request("/thoughts/g1/blocks", { headers: headers() });
    expect(listed.status).toBe(200);
    const blocks = (await listed.json()) as { id: string; startsAt: string; note: string }[];
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.id).toBe(id);
    expect(blocks[0]?.startsAt).toBe(START);
    expect(blocks[0]?.note).toBe("billing migration");

    const deleted = await app.request(`/thoughts/g1/blocks/${id}`, {
      method: "DELETE",
      headers: headers(),
    });
    expect(deleted.status).toBe(200);
    expect(blocksOf(db, "g1")).toHaveLength(0);
  });

  it("records block.created and block.deleted events with ids only", async () => {
    const { db, app } = setup();
    addGoal(db, "g1");
    const created = await app.request("/thoughts/g1/blocks", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ startsAt: START, endsAt: END, note: "secret plan" }),
    });
    const { id } = (await created.json()) as { id: string };
    await app.request(`/thoughts/g1/blocks/${id}`, { method: "DELETE", headers: headers() });

    const rows = db
      .select()
      .from(schema.events)
      .where(eq(schema.events.kind, "block.created"))
      .all();
    expect(rows).toHaveLength(1);
    const payload = JSON.parse(rows[0]?.payload ?? "{}") as Record<string, unknown>;
    expect(payload["thoughtId"]).toBe("g1");
    expect(payload["blockId"]).toBe(id);
    expect(JSON.stringify(payload)).not.toContain("secret plan");

    const dels = db
      .select()
      .from(schema.events)
      .where(eq(schema.events.kind, "block.deleted"))
      .all();
    expect(dels).toHaveLength(1);
  });

  it("rejects an end that is not after the start", async () => {
    const { db, app } = setup();
    addGoal(db, "g1");
    for (const [startsAt, endsAt] of [
      [END, START],
      [START, START],
    ]) {
      const res = await app.request("/thoughts/g1/blocks", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ startsAt, endsAt }),
      });
      expect(res.status).toBe(400);
    }
    expect(blocksOf(db, "g1")).toHaveLength(0);
  });

  it("rejects malformed datetimes and missing fields", async () => {
    const { db, app } = setup();
    addGoal(db, "g1");
    for (const body of [
      { startsAt: "tomorrow", endsAt: END },
      { startsAt: START },
      { endsAt: END },
      {},
    ]) {
      const res = await app.request("/thoughts/g1/blocks", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(400);
    }
  });

  it("404s on an unknown goal and 409s on a thought that is not an open goal", async () => {
    const { db, app } = setup();
    addGoal(db, "g1", { state: "seedling" });
    addGoal(db, "g2", { state: "closed" });

    const missing = await app.request("/thoughts/nope/blocks", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ startsAt: START, endsAt: END }),
    });
    expect(missing.status).toBe(404);

    for (const id of ["g1", "g2"]) {
      const res = await app.request(`/thoughts/${id}/blocks`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ startsAt: START, endsAt: END }),
      });
      expect(res.status).toBe(409);
    }
    const listed = await app.request("/thoughts/g1/blocks", { headers: headers() });
    expect(await listed.json()).toEqual([]);
  });

  it("404s when deleting a block through the wrong goal or an unknown id", async () => {
    const { db, app } = setup();
    addGoal(db, "g1");
    addGoal(db, "g2");
    db.insert(schema.timeBlocks)
      .values({ id: "b1", thoughtId: "g1", startsAt: START, endsAt: END })
      .run();

    for (const url of ["/thoughts/g2/blocks/b1", "/thoughts/g1/blocks/nope"]) {
      const res = await app.request(url, { method: "DELETE", headers: headers() });
      expect(res.status).toBe(404);
    }
    expect(blocksOf(db, "g1")).toHaveLength(1);
  });

  it("removes a goal's blocks when the goal is marked done", async () => {
    const { db, app } = setup();
    addGoal(db, "g1");
    db.insert(schema.timeBlocks)
      .values({ id: "b1", thoughtId: "g1", startsAt: START, endsAt: END })
      .run();

    const res = await app.request("/goals/g1/done", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ subGoals: "parent" }),
    });
    expect(res.status).toBe(200);
    expect(blocksOf(db, "g1")).toHaveLength(0);
  });

  it("removes a goal's blocks when the goal is prune-dropped", async () => {
    const { db, app } = setup();
    addGoal(db, "g1");
    db.insert(schema.timeBlocks)
      .values({ id: "b1", thoughtId: "g1", startsAt: START, endsAt: END })
      .run();

    const res = await app.request("/goals/g1/prune", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ choice: "drop" }),
    });
    expect(res.status).toBe(200);
    expect(blocksOf(db, "g1")).toHaveLength(0);
  });

  it("removes a goal's blocks when the goal is deleted", async () => {
    const { db, app } = setup();
    addGoal(db, "g1");
    db.insert(schema.timeBlocks)
      .values({ id: "b1", thoughtId: "g1", startsAt: START, endsAt: END })
      .run();

    const res = await app.request("/goals/g1", { method: "DELETE", headers: headers() });
    expect(res.status).toBe(200);
    expect(blocksOf(db, "g1")).toHaveLength(0);
  });

  it("removes a goal's blocks when PATCH moves it out of the goal state", async () => {
    const { db, app } = setup();
    addGoal(db, "g1");
    db.insert(schema.timeBlocks)
      .values({ id: "b1", thoughtId: "g1", startsAt: START, endsAt: END })
      .run();

    const res = await app.request("/thoughts/g1", {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ state: "parked" }),
    });
    expect(res.status).toBe(200);
    expect(blocksOf(db, "g1")).toHaveLength(0);
  });
});
