import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import type { Adapter } from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

const suggestMock = vi.hoisted(() => vi.fn());

vi.mock("@mind/pipeline", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mind/pipeline")>();
  return { ...actual, suggestQuestions: suggestMock };
});

process.env["MIND_TEST_TOKEN"] = "test-token";
const DATA = mkdtempSync(join(tmpdir(), "mind-conv-data-"));
process.env["MIND_DATA_DIR"] = DATA;

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

const mail: Adapter = {
  id: "mail",
  capabilities: { canSend: true, canStream: false },
  start: async () => {},
  stop: async () => {},
  send: async () => ({ externalId: "x" }),
};

function setup() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  const registry = new AdapterRegistry();
  registry.register(mail);
  return { db, app: buildApp(db, registry) };
}
type Setup = ReturnType<typeof setup>;

const headers = () => ({
  Authorization: `Bearer ${auth.getToken()}`,
  "Content-Type": "application/json",
});
const call = (app: Setup["app"], method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: headers(),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

function seed(db: Setup["db"]) {
  db.insert(schema.thoughts).values({ id: "g", title: "Clarify it", state: "goal" }).run();
  db.insert(schema.signals)
    .values({
      id: "s1",
      adapter: "mail",
      externalId: "ext-s1",
      threadId: "thread-1",
      sender: "owner@example.test",
      recipients: "[]",
      kind: "email",
      body: "Vague.",
      receivedAt: new Date().toISOString(),
      disposition: "escalated",
      thoughtId: "g",
      dedupeKey: "s1",
    })
    .run();
}

beforeEach(() => {
  process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-conv-config-"));
  suggestMock.mockReset();
});
afterEach(() => {
  rmSync(process.env["MIND_CONFIG_DIR"] ?? "", { recursive: true, force: true });
});

describe("a conversation starts with an Ask", () => {
  it("is created for the person asked, can be taken over, resumed, and stopped", async () => {
    const { db, app } = setup();
    seed(db);
    await call(app, "POST", "/thoughts/g/questions", { text: "Who is the audience?" });
    const ask = await call(app, "POST", "/thoughts/g/questions/ask", { signalId: "s1" });
    expect(ask.status).toBe(201);

    const first = (await (await call(app, "GET", "/thoughts/g/conversation")).json()) as {
      conversation: { state: string; counterpart: string; threadId: string } | null;
      settings: { reviewBeforeSend: boolean };
    };
    expect(first.conversation).toMatchObject({
      state: "auto",
      counterpart: "owner@example.test",
      threadId: "thread-1",
    });
    // Review before send is on until the operator turns it off.
    expect(first.settings.reviewBeforeSend).toBe(true);

    expect((await call(app, "PATCH", "/thoughts/g/conversation", { state: "manual" })).status).toBe(
      200,
    );
    expect((await call(app, "PATCH", "/thoughts/g/conversation", { state: "manual" })).status).toBe(
      422,
    );
    expect((await call(app, "PATCH", "/thoughts/g/conversation", { state: "auto" })).status).toBe(
      200,
    );
    expect(
      (await call(app, "PATCH", "/thoughts/g/conversation", { state: "stopped" })).status,
    ).toBe(200);
    expect((await call(app, "PATCH", "/thoughts/g/conversation", { state: "auto" })).status).toBe(
      422,
    );
    const events = db
      .select()
      .from(schema.events)
      .all()
      .filter((e) => e.kind === "conversation.state");
    expect(events).toHaveLength(3);
  });

  it("has none for a goal that was never asked, and refuses bad input", async () => {
    const { db, app } = setup();
    seed(db);
    const none = (await (await call(app, "GET", "/thoughts/g/conversation")).json()) as {
      conversation: unknown;
    };
    expect(none.conversation).toBeNull();
    expect((await call(app, "PATCH", "/thoughts/g/conversation", { state: "manual" })).status).toBe(
      404,
    );
    expect((await call(app, "PATCH", "/thoughts/g/conversation", { state: "done" })).status).toBe(
      400,
    );
    expect((await call(app, "GET", "/thoughts/nope/conversation")).status).toBe(404);
  });

  it("is deleted with its goal", async () => {
    const { db, app } = setup();
    seed(db);
    await call(app, "POST", "/thoughts/g/questions", { text: "Q?" });
    await call(app, "POST", "/thoughts/g/questions/ask", { signalId: "s1" });
    expect(db.select().from(schema.goalConversations).all()).toHaveLength(1);
    await call(app, "DELETE", "/goals/g");
    expect(db.select().from(schema.goalConversations).all()).toHaveLength(0);
  });
});

describe("clarify settings", () => {
  it("defaults to review before send on and no automatic acceptance", async () => {
    const { app } = setup();
    const res = (await (await call(app, "GET", "/admin/clarify")).json()) as Record<
      string,
      unknown
    >;
    expect(res).toMatchObject({
      reviewBeforeSend: true,
      autoAcceptThreshold: null,
      maxAgentMessages: 3,
      maxAutoPerDay: 10,
      expireHours: 72,
    });
  });

  it("saves changes and refuses values outside the limits", async () => {
    const { app } = setup();
    const ok = await call(app, "PUT", "/admin/clarify", {
      reviewBeforeSend: false,
      autoAcceptThreshold: 0.9,
      trustWindow: 20,
      maxAgentMessages: 2,
      maxAutoPerDay: 5,
      expireHours: 48,
    });
    expect(ok.status).toBe(200);
    const back = (await (await call(app, "GET", "/admin/clarify")).json()) as {
      reviewBeforeSend: boolean;
      autoAcceptThreshold: number;
    };
    expect(back).toMatchObject({ reviewBeforeSend: false, autoAcceptThreshold: 0.9 });
    expect((await call(app, "PUT", "/admin/clarify", { autoAcceptThreshold: 0.2 })).status).toBe(
      400,
    );
    expect((await call(app, "PUT", "/admin/clarify", { maxAgentMessages: 99 })).status).toBe(400);
  });
});

describe("accepting suggestions unasked, by the operator's own threshold", () => {
  const decide = (db: Setup["db"], accepted: number, rejected: number) => {
    let t = Date.now() - 100_000;
    const add = (kind: string) => {
      t += 1000;
      db.insert(schema.events)
        .values({ id: `e${t}`, actor: "user", kind, at: new Date(t).toISOString(), payload: "{}" })
        .run();
    };
    for (let i = 0; i < accepted; i += 1) add("clarification.suggestion_accepted");
    for (let i = 0; i < rejected; i += 1) add("clarification.suggestion_rejected");
  };
  const suggest = async (app: Setup["app"], db: Setup["db"]) => {
    suggestMock.mockResolvedValueOnce(["Which formats?"]);
    await call(app, "POST", "/thoughts/g/questions/suggest", {});
    return db.select().from(schema.goalQuestions).all().at(-1);
  };
  const threshold = (app: Setup["app"], autoAcceptThreshold: number | null) =>
    call(app, "PUT", "/admin/clarify", {
      reviewBeforeSend: true,
      autoAcceptThreshold,
      trustWindow: 20,
      maxAgentMessages: 3,
      maxAutoPerDay: 10,
      expireHours: 72,
    });

  it("leaves suggestions for the operator by default, even with a good history", async () => {
    const { db, app } = setup();
    seed(db);
    decide(db, 20, 0);
    expect((await suggest(app, db))?.status).toBe("suggested");
  });

  it("accepts them once enough were decided and enough of those were accepted", async () => {
    const { db, app } = setup();
    seed(db);
    await threshold(app, 0.8);
    decide(db, 18, 2);
    expect((await suggest(app, db))?.status).toBe("open");
  });

  it("keeps asking when too few were decided, or too few were accepted", async () => {
    const { db, app } = setup();
    seed(db);
    await threshold(app, 0.8);
    decide(db, 5, 0);
    expect((await suggest(app, db))?.status).toBe("suggested");
    decide(db, 5, 10);
    expect((await suggest(app, db))?.status).toBe("suggested");
  });

  it("records the operator's own accept and reject, and nothing for an automatic acceptance", async () => {
    const { db, app } = setup();
    seed(db);
    db.insert(schema.goalQuestions)
      .values([
        { id: "a", thoughtId: "g", text: "A?", author: "model", status: "suggested" },
        { id: "b", thoughtId: "g", text: "B?", author: "model", status: "suggested" },
      ])
      .run();
    await call(app, "PATCH", "/thoughts/g/questions/a", { status: "open" });
    await call(app, "PATCH", "/thoughts/g/questions/b", { status: "dropped" });
    const kinds = db
      .select()
      .from(schema.events)
      .all()
      .map((e) => e.kind);
    expect(kinds).toContain("clarification.suggestion_accepted");
    expect(kinds).toContain("clarification.suggestion_rejected");

    await threshold(app, 0.5);
    decide(db, 20, 0);
    const before = db
      .select()
      .from(schema.events)
      .all()
      .filter((e) => e.kind.startsWith("clarification.suggestion_")).length;
    await suggest(app, db);
    const after = db
      .select()
      .from(schema.events)
      .all()
      .filter((e) => e.kind.startsWith("clarification.suggestion_")).length;
    expect(after).toBe(before);
  });
});
