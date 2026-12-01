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
  process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-goals-config-"));
  process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-goals-data-"));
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
function addSignal(db: Setup["db"], id: string, goalId: string, receivedAt: string) {
  db.insert(schema.signals)
    .values({
      id,
      adapter: "t",
      externalId: id,
      sender: "a@example.test",
      recipients: "[]",
      kind: "email",
      body: "b",
      receivedAt,
      disposition: "escalated",
      thoughtId: goalId,
      dedupeKey: id,
    })
    .run();
}
const post = (app: Setup["app"], path: string, body?: unknown) =>
  app.request(path, {
    method: "POST",
    headers: headers(),
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const list = async (app: Setup["app"]) =>
  (await (await app.request("/goals", { headers: headers() })).json()) as {
    id: string;
    focused: boolean;
    resurfaced: string[];
    stale: boolean;
  }[];

describe("/goals focus set", () => {
  it("requires the token", async () => {
    expect((await setup().app.request("/goals")).status).toBe(401);
  });

  it("lists goals as Later until they are focused", async () => {
    const { db, app } = setup();
    addGoal(db, "a");
    expect(await list(app)).toEqual([expect.objectContaining({ id: "a", focused: false })]);
  });

  it("focuses and unfocuses a goal, and records each", async () => {
    const { db, app } = setup();
    addGoal(db, "a");
    expect((await post(app, "/goals/a/focus")).status).toBe(200);
    expect((await list(app))[0]?.focused).toBe(true);
    const del = await app.request("/goals/a/focus", { method: "DELETE", headers: headers() });
    expect(del.status).toBe(200);
    expect((await list(app))[0]?.focused).toBe(false);
    const kinds = db
      .select()
      .from(schema.events)
      .all()
      .map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(["goal.focused", "goal.unfocused"]));
  });

  it("refuses a fourth goal at the default limit of 3 and names who is in focus", async () => {
    const { db, app } = setup();
    for (const id of ["a", "b", "c", "d"]) addGoal(db, id);
    for (const id of ["a", "b", "c"])
      expect((await post(app, `/goals/${id}/focus`)).status).toBe(200);

    const res = await post(app, "/goals/d/focus");
    expect(res.status).toBe(409);
    const body = (await res.json()) as { limit: number; focused: { id: string; title: string }[] };
    expect(body.limit).toBe(3);
    expect(body.focused.map((g) => g.id).sort()).toEqual(["a", "b", "c"]);
    expect((await list(app)).find((g) => g.id === "d")?.focused).toBe(false);
  });

  it("follows the limit setting", async () => {
    const { db, app } = setup();
    schema.writeFocusSettings({ ...schema.DEFAULT_FOCUS_SETTINGS, limit: 1 });
    addGoal(db, "a");
    addGoal(db, "b");
    expect((await post(app, "/goals/a/focus")).status).toBe(200);
    expect((await post(app, "/goals/b/focus")).status).toBe(409);
  });

  it("lets a goal already in focus be focused again when the set is full", async () => {
    const { db, app } = setup();
    schema.writeFocusSettings({ ...schema.DEFAULT_FOCUS_SETTINGS, limit: 1 });
    addGoal(db, "a");
    await post(app, "/goals/a/focus");
    expect((await post(app, "/goals/a/focus")).status).toBe(200);
  });

  it("404s for an unknown goal and for a thought that is not a goal", async () => {
    const { db, app } = setup();
    db.insert(schema.thoughts).values({ id: "t", title: "T", body: "", state: "seedling" }).run();
    expect((await post(app, "/goals/nope/focus")).status).toBe(404);
    expect((await post(app, "/goals/t/focus")).status).toBe(404);
  });
});

describe("/goals resurfacing", () => {
  it("explains why a Later goal deserves a look", async () => {
    const { db, app } = setup();
    const old = new Date(Date.now() - 5 * 86_400_000).toISOString();
    addGoal(db, "sig", { updatedAt: old });
    addSignal(db, "s1", "sig", new Date().toISOString());
    addGoal(db, "late", {
      updatedAt: old,
      escalateBy: new Date(Date.now() - 3_600_000).toISOString(),
    });
    addGoal(db, "quiet", { updatedAt: new Date().toISOString() });

    const goals = await list(app);
    expect(goals.find((g) => g.id === "sig")?.resurfaced).toEqual(["new_signal"]);
    expect(goals.find((g) => g.id === "late")?.resurfaced).toEqual(["deadline_passed"]);
    expect(goals.find((g) => g.id === "quiet")?.resurfaced).toEqual([]);
  });

  it("does not resurface a goal that is in focus", async () => {
    const { db, app } = setup();
    addGoal(db, "a", { updatedAt: new Date(Date.now() - 5 * 86_400_000).toISOString() });
    addSignal(db, "s1", "a", new Date().toISOString());
    await post(app, "/goals/a/focus");
    expect((await list(app))[0]?.resurfaced).toEqual([]);
  });

  it("stops resurfacing once the operator touches the goal", async () => {
    const { db, app } = setup();
    addGoal(db, "a", { updatedAt: new Date(Date.now() - 5 * 86_400_000).toISOString() });
    addSignal(db, "s1", "a", new Date().toISOString());
    expect((await list(app))[0]?.resurfaced).toEqual(["new_signal"]);
    await post(app, "/goals/a/prune", { choice: "keep" });
    expect((await list(app))[0]?.resurfaced).toEqual([]);
  });
});

describe("/goals pruning", () => {
  const stale = () => new Date(Date.now() - 45 * 86_400_000).toISOString();

  it("marks a goal with no activity for the stale period", async () => {
    const { db, app } = setup();
    addGoal(db, "old", { updatedAt: stale() });
    addGoal(db, "fresh");
    const goals = await list(app);
    expect(goals.find((g) => g.id === "old")?.stale).toBe(true);
    expect(goals.find((g) => g.id === "fresh")?.stale).toBe(false);
  });

  it("keep touches the goal so it is no longer stale", async () => {
    const { db, app } = setup();
    addGoal(db, "old", { updatedAt: stale() });
    await post(app, "/goals/old/prune", { choice: "keep" });
    expect((await list(app))[0]?.stale).toBe(false);
  });

  it("later removes it from focus", async () => {
    const { db, app } = setup();
    addGoal(db, "a");
    await post(app, "/goals/a/focus");
    await post(app, "/goals/a/prune", { choice: "later" });
    expect((await list(app))[0]?.focused).toBe(false);
  });

  it("drop closes the goal, keeps its signals, and records only the id and the choice", async () => {
    const { db, app } = setup();
    addGoal(db, "a", { title: "Secret project name" });
    addSignal(db, "s1", "a", new Date().toISOString());
    await post(app, "/goals/a/prune", { choice: "drop" });

    expect(await list(app)).toEqual([]);
    expect(db.select().from(schema.signals).where(eq(schema.signals.id, "s1")).all()).toHaveLength(
      1,
    );
    const event = db
      .select()
      .from(schema.events)
      .all()
      .find((e) => e.kind === "goal.pruned");
    expect(JSON.parse(event?.payload ?? "{}")).toEqual({ goalId: "a", choice: "drop" });
    expect(event?.payload).not.toContain("Secret");
  });

  it("rejects an unknown choice", async () => {
    const { db, app } = setup();
    addGoal(db, "a");
    expect((await post(app, "/goals/a/prune", { choice: "delete" })).status).toBe(400);
  });
});

describe("setting a goal's dates", () => {
  it("accepts a deadline and a review date, and clears them with null", async () => {
    const { db, app } = setup();
    addGoal(db, "a");
    const patch = (body: unknown) =>
      app.request("/thoughts/a", {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify(body),
      });
    const when = new Date(Date.now() + 86_400_000).toISOString();

    expect((await patch({ escalateBy: when, reviewAt: when })).status).toBe(200);
    const row = db.select().from(schema.thoughts).where(eq(schema.thoughts.id, "a")).get();
    expect(row?.escalateBy).toBe(when);
    expect(row?.reviewAt).toBe(when);

    expect((await patch({ escalateBy: null })).status).toBe(200);
    expect(
      db.select().from(schema.thoughts).where(eq(schema.thoughts.id, "a")).get()?.escalateBy,
    ).toBeNull();
    expect((await patch({ escalateBy: "tomorrow" })).status).toBe(400);
  });

  it("a deadline within the window brings a Later goal back", async () => {
    const { db, app } = setup();
    addGoal(db, "a");
    await app.request("/thoughts/a", {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ escalateBy: new Date(Date.now() + 2 * 86_400_000).toISOString() }),
    });
    expect((await list(app))[0]?.resurfaced).toEqual(["deadline_near"]);
  });
});

describe("DELETE /goals/:id", () => {
  const del = (app: Setup["app"], id: string) =>
    app.request(`/goals/${id}`, { method: "DELETE", headers: headers() });
  const exists = (db: Setup["db"], id: string) =>
    db.select().from(schema.thoughts).where(eq(schema.thoughts.id, id)).get() !== undefined;

  it("deletes the goal and every sub-goal below it, and leaves other goals alone", async () => {
    const { db, app } = setup();
    addGoal(db, "top");
    addGoal(db, "mid", { parentId: "top" });
    addGoal(db, "leaf", { parentId: "mid" });
    addGoal(db, "other");
    const res = await del(app, "top");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, deleted: 3 });
    expect(exists(db, "top")).toBe(false);
    expect(exists(db, "mid")).toBe(false);
    expect(exists(db, "leaf")).toBe(false);
    expect(exists(db, "other")).toBe(true);
  });

  it("unlinks the signals instead of deleting them, so they are back in the Queue", async () => {
    const { db, app } = setup();
    addGoal(db, "g");
    addGoal(db, "sub", { parentId: "g" });
    addSignal(db, "s1", "g", new Date().toISOString());
    addSignal(db, "s2", "sub", new Date().toISOString());
    await del(app, "g");
    const rows = db.select().from(schema.signals).all();
    expect(rows.map((s) => s.id).sort()).toEqual(["s1", "s2"]);
    expect(rows.every((s) => s.thoughtId === null)).toBe(true);
    const queue = (await (await app.request("/queue", { headers: headers() })).json()) as {
      signalId: string;
      goalId: string | null;
    }[];
    expect(queue.filter((i) => ["s1", "s2"].includes(i.signalId)).map((i) => i.goalId)).toEqual([
      null,
      null,
    ]);
  });

  it("removes the goal's charters and clears links from actions, and records one event", async () => {
    const { db, app } = setup();
    addGoal(db, "g");
    addSignal(db, "s1", "g", new Date().toISOString());
    db.insert(schema.charters).values({ id: "c1", thoughtId: "g" }).run();
    db.insert(schema.actions)
      .values({
        id: "a1",
        thoughtId: "g",
        signalId: "s1",
        kind: "reply",
        payload: "{}",
        adapter: "t",
      })
      .run();
    expect((await del(app, "g")).status).toBe(200);
    expect(db.select().from(schema.charters).all()).toHaveLength(0);
    expect(db.select().from(schema.actions).get()?.thoughtId).toBeNull();
    const ev = db
      .select()
      .from(schema.events)
      .all()
      .find((e) => e.kind === "goal.deleted");
    expect(JSON.parse(ev?.payload ?? "{}")).toMatchObject({
      goalId: "g",
      deleted: 1,
      signalsUnlinked: 1,
    });
    // Counts and ids only, never the title.
    expect(ev?.payload).not.toContain("title");
  });

  it("404s for an unknown goal", async () => {
    const { app } = setup();
    expect((await del(app, "nope")).status).toBe(404);
  });
});

describe("POST /goals/:id/done", () => {
  const queue = async (app: Setup["app"]) =>
    (await (await app.request("/queue", { headers: headers() })).json()) as {
      signalId: string;
      goalId: string | null;
    }[];
  const thought = (db: Setup["db"], id: string) =>
    db.select().from(schema.thoughts).where(eq(schema.thoughts.id, id)).get();
  const signalGoal = (db: Setup["db"], id: string) =>
    db.select().from(schema.signals).where(eq(schema.signals.id, id)).get()?.thoughtId;

  it("closes the goal, takes it out of focus, and records it", async () => {
    const { db, app } = setup();
    addGoal(db, "g", { focusedAt: new Date().toISOString() });
    expect((await post(app, "/goals/g/done", {})).status).toBe(200);
    expect(thought(db, "g")?.state).toBe("closed");
    expect(thought(db, "g")?.focusedAt).toBeNull();
    expect((await list(app)).map((x) => x.id)).not.toContain("g");
    const ev = db
      .select()
      .from(schema.events)
      .all()
      .find((e) => e.kind === "goal.done");
    expect(JSON.parse(ev?.payload ?? "{}")).toMatchObject({ goalId: "g" });
  });

  it("marks signals still waiting on the goal as handled", async () => {
    const { db, app } = setup();
    addGoal(db, "g");
    addSignal(db, "s1", "g", new Date().toISOString());
    expect((await queue(app)).map((i) => i.signalId)).toContain("s1");

    await post(app, "/goals/g/done", {});
    const s1 = db.select().from(schema.signals).where(eq(schema.signals.id, "s1")).get();
    expect(s1?.reviewedAt).not.toBeNull();
    expect(signalGoal(db, "s1")).toBe("g");
    expect((await queue(app)).map((i) => i.signalId)).not.toContain("s1");
    const ev = db
      .select()
      .from(schema.events)
      .all()
      .find((e) => e.kind === "goal.done");
    expect(JSON.parse(ev?.payload ?? "{}")).toMatchObject({ signalsHandled: 1 });
  });

  it("handles the waiting signals of sub-goals closed with it", async () => {
    const { db, app } = setup();
    addGoal(db, "top");
    addGoal(db, "sub", { parentId: "top" });
    addSignal(db, "s2", "sub", new Date().toISOString());
    await post(app, "/goals/top/done", { subGoals: "done" });
    expect(
      db.select().from(schema.signals).where(eq(schema.signals.id, "s2")).get()?.reviewedAt,
    ).not.toBeNull();
  });

  it("marks open sub-goals done too, or moves them up a level", async () => {
    const { db, app } = setup();
    addGoal(db, "top");
    addGoal(db, "mid", { parentId: "top" });
    addGoal(db, "leaf", { parentId: "mid" });
    addGoal(db, "other", { parentId: "mid" });
    await post(app, "/goals/mid/done", { subGoals: "parent" });
    expect(thought(db, "leaf")?.parentId).toBe("top");
    expect(thought(db, "leaf")?.state).toBe("goal");

    await post(app, "/goals/top/done", { subGoals: "done" });
    expect(thought(db, "leaf")?.state).toBe("closed");
    expect(thought(db, "other")?.state).toBe("closed");
  });

  it("moves sub-goals of a top-level goal to the top level", async () => {
    const { db, app } = setup();
    addGoal(db, "top");
    addGoal(db, "sub", { parentId: "top" });
    await post(app, "/goals/top/done", { subGoals: "parent" });
    expect(thought(db, "sub")?.parentId).toBeNull();
  });

  it("404s for an unknown or already closed goal and rejects a bad choice", async () => {
    const { db, app } = setup();
    expect((await post(app, "/goals/none/done", {})).status).toBe(404);
    addGoal(db, "g", { state: "closed" });
    expect((await post(app, "/goals/g/done", {})).status).toBe(404);
    addGoal(db, "h");
    expect((await post(app, "/goals/h/done", { subGoals: "elsewhere" })).status).toBe(400);
  });
});

describe("PATCH /thoughts/:id description", () => {
  it("saves a goal's description and records that it changed without copying the text", async () => {
    const { db, app } = setup();
    addGoal(db, "g");
    const res = await app.request("/thoughts/g", {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ body: "## Why\n\nWaiting on the vendor's fix." }),
    });
    expect(res.status).toBe(200);
    const row = db.select().from(schema.thoughts).where(eq(schema.thoughts.id, "g")).get();
    expect(row?.body).toBe("## Why\n\nWaiting on the vendor's fix.");
    const ev = db
      .select()
      .from(schema.events)
      .all()
      .find((e) => e.kind === "thought.updated");
    expect(ev?.payload).not.toContain("vendor");
    expect(JSON.parse(ev?.payload ?? "{}")).toMatchObject({
      thoughtId: "g",
      changes: { body: { changed: true, chars: 36 } },
    });
  });

  it("refuses a description over 20,000 characters, and an empty one clears it", async () => {
    const { db, app } = setup();
    addGoal(db, "g", { body: "old" });
    const patch = (body: unknown) =>
      app.request("/thoughts/g", {
        method: "PATCH",
        headers: headers(),
        body: JSON.stringify(body),
      });
    expect((await patch({ body: "x".repeat(20_001) })).status).toBe(400);
    expect((await patch({ body: "" })).status).toBe(200);
    expect(db.select().from(schema.thoughts).where(eq(schema.thoughts.id, "g")).get()?.body).toBe(
      "",
    );
  });
});

describe("agent activity", () => {
  const agentPost = (app: Setup["app"], body: unknown) => post(app, "/events/agent-activity", body);

  it("accepts the four phases for an open goal and appends an agent.goal_activity event", async () => {
    const { db, app } = setup();
    addGoal(db, "g");
    for (const phase of ["started", "heartbeat", "finished", "failed"]) {
      const res = await agentPost(app, { goalId: "g", agent: "devin", phase });
      expect(res.status).toBe(201);
    }
    const rows = db
      .select()
      .from(schema.events)
      .all()
      .filter((e) => e.kind === "agent.goal_activity");
    expect(rows).toHaveLength(4);
    expect(rows[0]?.actor).toBe("system");
    expect(JSON.parse(rows[0]?.payload ?? "{}")).toEqual({
      goalId: "g",
      agent: "devin",
      phase: "started",
    });
  });

  it("rejects unknown phases, unknown goals, and goals that are not open", async () => {
    const { db, app } = setup();
    addGoal(db, "g");
    db.insert(schema.thoughts).values({ id: "closed", title: "Done", state: "closed" }).run();

    expect((await agentPost(app, { goalId: "g", agent: "devin", phase: "paused" })).status).toBe(
      400,
    );
    expect(
      (await agentPost(app, { goalId: "nope", agent: "devin", phase: "started" })).status,
    ).toBe(404);
    expect(
      (await agentPost(app, { goalId: "closed", agent: "devin", phase: "started" })).status,
    ).toBe(404);
  });

  it("GET /goals reports agentActivity only while the newest report is fresh started/heartbeat", async () => {
    const { db, app } = setup();
    addGoal(db, "working");
    addGoal(db, "done");
    addGoal(db, "idle");

    await agentPost(app, { goalId: "working", agent: "devin", phase: "started" });
    await agentPost(app, { goalId: "done", agent: "devin", phase: "started" });
    // Two route posts can land in the same millisecond; give finished a clearly
    // later `at` so it is unambiguously the newest event.
    db.insert(schema.events)
      .values({
        id: "fin-1",
        at: new Date(Date.now() + 1_000).toISOString(),
        actor: "system",
        kind: "agent.goal_activity",
        payload: JSON.stringify({ goalId: "done", agent: "devin", phase: "finished" }),
      })
      .run();

    const goals = (await (await app.request("/goals", { headers: headers() })).json()) as {
      id: string;
      agentActivity: { agent: string; since: string } | null;
    }[];
    const byId = new Map(goals.map((g) => [g.id, g.agentActivity]));
    expect(byId.get("working")).toMatchObject({ agent: "devin" });
    expect(byId.get("done")).toBeNull();
    expect(byId.get("idle")).toBeNull();
  });

  it("an expired heartbeat yields no agentActivity, and agent activity keeps a goal from going stale", async () => {
    const { db, app } = setup();
    schema.writeFocusSettings({ ...schema.DEFAULT_FOCUS_SETTINGS, staleDays: 7 });
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    const agentEvent = (id: string, goalId: string, at: string) =>
      db
        .insert(schema.events)
        .values({
          id,
          at,
          actor: "system",
          kind: "agent.goal_activity",
          payload: JSON.stringify({ goalId, agent: "devin", phase: "heartbeat" }),
        })
        .run();

    // Touched 10 days ago, but an agent heartbeat just now: working, not stale.
    addGoal(db, "live", { updatedAt: daysAgo(10) });
    agentEvent("e1", "live", new Date().toISOString());
    // Touched 10 days ago and its only agent report is 8 days old: expired, stale.
    const agentOld = daysAgo(8);
    addGoal(db, "expired", { updatedAt: daysAgo(10) });
    agentEvent("e2", "expired", agentOld);

    const goals = (await (await app.request("/goals", { headers: headers() })).json()) as {
      id: string;
      agentActivity: unknown;
      stale: boolean;
      lastActivityAt: string;
    }[];
    const byId = new Map(goals.map((g) => [g.id, g]));
    expect(byId.get("live")?.agentActivity).toMatchObject({ agent: "devin" });
    expect(byId.get("live")?.stale).toBe(false);
    expect(byId.get("expired")?.agentActivity).toBeNull();
    expect(byId.get("expired")?.stale).toBe(true);
    expect(byId.get("expired")?.lastActivityAt).toBe(agentOld);
  });
});
