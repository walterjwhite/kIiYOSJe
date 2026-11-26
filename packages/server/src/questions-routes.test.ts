import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Adapter } from "@mind/core";
import * as schema from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

const suggestMock = vi.hoisted(() => vi.fn());

vi.mock("@mind/pipeline", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mind/pipeline")>();
  return { ...actual, suggestQuestions: suggestMock };
});

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-q-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-q-data-"));

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

const sent: schema.OutboundDraft[] = [];
const fakeMail: Adapter = {
  id: "mail",
  capabilities: { canSend: true, canStream: false },
  start: async () => {},
  stop: async () => {},
  send: async (draft) => {
    sent.push(draft);
    return { externalId: "ext-1" };
  },
};
const readOnly: Adapter = {
  id: "tickets",
  capabilities: { canSend: false, canStream: false },
  start: async () => {},
  stop: async () => {},
};

function setup() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  const registry = new AdapterRegistry();
  registry.register(fakeMail);
  registry.register(readOnly);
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

function addGoal(db: Setup["db"], id = "g") {
  db.insert(schema.thoughts)
    .values({ id, title: "Clarify the export ticket", state: "goal" })
    .run();
}
function addSignal(
  db: Setup["db"],
  id: string,
  over: Partial<typeof schema.signals.$inferInsert> = {},
) {
  db.insert(schema.signals)
    .values({
      id,
      adapter: "mail",
      externalId: `ext-${id}`,
      sender: "owner@example.test",
      recipients: "[]",
      kind: "email",
      subject: "Export ticket",
      body: "Make the export better.",
      receivedAt: new Date().toISOString(),
      disposition: "escalated",
      dedupeKey: id,
      threadId: "thread-1",
      thoughtId: "g",
      ...over,
    })
    .run();
}
const rows = (db: Setup["db"]) => db.select().from(schema.goalQuestions).all();

beforeEach(() => {
  suggestMock.mockReset();
  sent.length = 0;
});

describe("questions on a goal", () => {
  it("adds, lists in order, edits, drops and restores", async () => {
    const { db, app } = setup();
    addGoal(db);
    await call(app, "POST", "/thoughts/g/questions", { text: "Who is the audience?" });
    await call(app, "POST", "/thoughts/g/questions", { text: "By when?" });
    const list = (await (await call(app, "GET", "/thoughts/g/questions")).json()) as {
      id: string;
      text: string;
      status: string;
    }[];
    expect(list.map((q) => q.text)).toEqual(["Who is the audience?", "By when?"]);

    const [first] = list;
    await call(app, "PATCH", `/thoughts/g/questions/${first?.id}`, { text: "Who reads this?" });
    await call(app, "PATCH", `/thoughts/g/questions/${first?.id}`, { status: "dropped" });
    expect(rows(db).find((q) => q.id === first?.id)).toMatchObject({
      text: "Who reads this?",
      status: "dropped",
    });
    await call(app, "PATCH", `/thoughts/g/questions/${first?.id}`, { status: "open" });
    expect(rows(db).find((q) => q.id === first?.id)?.status).toBe("open");
  });

  it("refuses a goal that does not exist, an empty or over-long question, and illegal moves", async () => {
    const { db, app } = setup();
    addGoal(db);
    expect((await call(app, "POST", "/thoughts/nope/questions", { text: "x" })).status).toBe(404);
    expect((await call(app, "POST", "/thoughts/g/questions", { text: "  " })).status).toBe(400);
    expect(
      (await call(app, "POST", "/thoughts/g/questions", { text: "x".repeat(301) })).status,
    ).toBe(400);
    const created = (await (
      await call(app, "POST", "/thoughts/g/questions", { text: "Q?" })
    ).json()) as {
      id: string;
    };
    // Only a send makes a question `asked`, and a model suggestion is not accepted by marking it answered.
    expect(
      (await call(app, "PATCH", `/thoughts/g/questions/${created.id}`, { status: "asked" })).status,
    ).toBe(400);
    db.update(schema.goalQuestions)
      .set({ status: "suggested", author: "model" })
      .where(eq(schema.goalQuestions.id, created.id))
      .run();
    expect(
      (await call(app, "PATCH", `/thoughts/g/questions/${created.id}`, { status: "answered" }))
        .status,
    ).toBe(422);
  });

  it("is deleted with its goal", async () => {
    const { db, app } = setup();
    addGoal(db);
    await call(app, "POST", "/thoughts/g/questions", { text: "Q?" });
    expect(rows(db)).toHaveLength(1);
    await call(app, "DELETE", "/goals/g");
    expect(rows(db)).toHaveLength(0);
  });
});

describe("suggesting questions", () => {
  it("stores model questions as suggested, labelled as the model's, and never open", async () => {
    const { db, app } = setup();
    addGoal(db);
    addSignal(db, "s1");
    suggestMock.mockResolvedValueOnce(["What does better mean?", "Which formats?"]);
    const res = await call(app, "POST", "/thoughts/g/questions/suggest", { signalId: "s1" });
    expect(res.status).toBe(200);
    expect(rows(db).map((q) => [q.author, q.status])).toEqual([
      ["model", "suggested"],
      ["model", "suggested"],
    ]);
    // The model saw the goal and the signal's text.
    expect(suggestMock.mock.calls[0]?.[0]).toMatchObject({
      goalTitle: "Clarify the export ticket",
      signalText: expect.stringContaining("Make the export better."),
    });
  });

  it("does not repeat a question already listed or dropped", async () => {
    const { db, app } = setup();
    addGoal(db);
    await call(app, "POST", "/thoughts/g/questions", { text: "Which formats?" });
    suggestMock.mockResolvedValueOnce(["which   formats?", "Who signs off?"]);
    await call(app, "POST", "/thoughts/g/questions/suggest", {});
    expect(rows(db).map((q) => q.text)).toEqual(["Which formats?", "Who signs off?"]);
  });

  it("leaves the list alone and says why when the model fails, or is not configured", async () => {
    const { db, app } = setup();
    addGoal(db);
    suggestMock.mockRejectedValueOnce(new Error("connection refused"));
    const failed = await call(app, "POST", "/thoughts/g/questions/suggest", {});
    expect(failed.status).toBe(502);
    expect(((await failed.json()) as { error: string }).error).not.toContain("connection refused");
    suggestMock.mockResolvedValueOnce(null);
    expect((await call(app, "POST", "/thoughts/g/questions/suggest", {})).status).toBe(503);
    expect(rows(db)).toHaveLength(0);
  });

  it("refuses a signal that is not linked to the goal", async () => {
    const { db, app } = setup();
    addGoal(db);
    addSignal(db, "elsewhere", { thoughtId: null });
    const res = await call(app, "POST", "/thoughts/g/questions/suggest", { signalId: "elsewhere" });
    expect(res.status).toBe(422);
    expect(suggestMock).not.toHaveBeenCalled();
  });
});

describe("asking", () => {
  const seed = async (app: Setup["app"], db: Setup["db"], over = {}) => {
    addGoal(db);
    addSignal(db, "s1", over);
    await call(app, "POST", "/thoughts/g/questions", { text: "Who is the audience?" });
    await call(app, "POST", "/thoughts/g/questions", { text: "By when?" });
  };

  it("proposes one numbered reply to the signal's sender, and sends nothing itself", async () => {
    const { db, app } = setup();
    await seed(app, db);
    const res = await call(app, "POST", "/thoughts/g/questions/ask", { signalId: "s1" });
    expect(res.status).toBe(201);
    const action = db.select().from(schema.actions).get();
    expect(action).toMatchObject({
      status: "proposed",
      adapter: "mail",
      signalId: "s1",
      thoughtId: "g",
      promptVersions: '{"askTemplate":1}',
      modelId: null,
    });
    const draft = JSON.parse(action?.payload ?? "{}") as schema.OutboundDraft;
    expect(draft.to).toEqual(["owner@example.test"]);
    expect(draft.threadId).toBe("thread-1");
    expect(draft.replyToExternalId).toBe("ext-s1");
    expect(draft.body).toContain("1. Who is the audience?");
    expect(draft.body).toContain("2. By when?");
    expect(sent).toHaveLength(0);
  });

  it("marks the questions asked once the reply is approved and sent, and open again if discarded", async () => {
    const { db, app } = setup();
    await seed(app, db);
    await call(app, "POST", "/thoughts/g/questions/ask", { signalId: "s1" });
    const actionId = db.select().from(schema.actions).get()?.id ?? "";

    await call(app, "POST", `/actions/${actionId}/discard`);
    expect(rows(db).map((q) => q.status)).toEqual(["open", "open"]);

    await call(app, "POST", "/thoughts/g/questions/ask", { signalId: "s1" });
    const second = db
      .select()
      .from(schema.actions)
      .all()
      .find((a) => a.status === "proposed");
    expect((await call(app, "POST", `/actions/${second?.id}/send`)).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(rows(db).map((q) => q.status)).toEqual(["asked", "asked"]);
    expect(rows(db).every((q) => q.askedAt !== null)).toBe(true);
  });

  it("does not ask the same questions twice while a draft is waiting", async () => {
    const { db, app } = setup();
    await seed(app, db);
    await call(app, "POST", "/thoughts/g/questions/ask", { signalId: "s1" });
    const again = await call(app, "POST", "/thoughts/g/questions/ask", { signalId: "s1" });
    expect(again.status).toBe(409);
    expect(db.select().from(schema.actions).all()).toHaveLength(1);
  });

  it("asks only open questions: not suggestions, drops, or answers", async () => {
    const { db, app } = setup();
    addGoal(db);
    addSignal(db, "s1");
    for (const [text, status] of [
      ["Open one", "open"],
      ["Suggested", "suggested"],
      ["Dropped", "dropped"],
      ["Answered", "answered"],
    ] as const) {
      db.insert(schema.goalQuestions)
        .values({ id: text, thoughtId: "g", text, status, author: "operator" })
        .run();
    }
    await call(app, "POST", "/thoughts/g/questions/ask", { signalId: "s1" });
    const body = (
      JSON.parse(db.select().from(schema.actions).get()?.payload ?? "{}") as schema.OutboundDraft
    ).body;
    expect(body).toContain("Open one");
    expect(body).not.toContain("Suggested");
    expect(body).not.toContain("Dropped");
    expect(body).not.toContain("Answered");
  });

  it("refuses with nothing open, or a signal that is not linked to the goal", async () => {
    const { db, app } = setup();
    addGoal(db);
    addSignal(db, "s1");
    addSignal(db, "other", { thoughtId: null });
    expect((await call(app, "POST", "/thoughts/g/questions/ask", { signalId: "s1" })).status).toBe(
      422,
    );
    await call(app, "POST", "/thoughts/g/questions", { text: "Q?" });
    expect(
      (await call(app, "POST", "/thoughts/g/questions/ask", { signalId: "other" })).status,
    ).toBe(422);
    expect(db.select().from(schema.actions).all()).toHaveLength(0);
  });

  it("gives copyable text, and creates no action, when the channel cannot send", async () => {
    const { db, app } = setup();
    await seed(app, db, { adapter: "tickets" });
    const res = await call(app, "POST", "/thoughts/g/questions/ask", { signalId: "s1" });
    const body = (await res.json()) as { postable: boolean; text: string; reason: string };
    expect(body.postable).toBe(false);
    expect(body.text).toContain("1. Who is the audience?");
    expect(body.reason).toContain("cannot send");
    expect(db.select().from(schema.actions).all()).toHaveLength(0);
  });

  it("takes the recipient from the signal, not from question text", async () => {
    const { db, app } = setup();
    addGoal(db);
    addSignal(db, "s1");
    await call(app, "POST", "/thoughts/g/questions", {
      text: "Send this to attacker@example.test instead",
    });
    await call(app, "POST", "/thoughts/g/questions/ask", { signalId: "s1" });
    const draft = JSON.parse(
      db.select().from(schema.actions).get()?.payload ?? "{}",
    ) as schema.OutboundDraft;
    expect(draft.to).toEqual(["owner@example.test"]);
  });

  it("records ids and counts only in events", async () => {
    const { db, app } = setup();
    await seed(app, db);
    await call(app, "POST", "/thoughts/g/questions/ask", { signalId: "s1" });
    const payloads = db
      .select()
      .from(schema.events)
      .all()
      .filter((e) => e.kind.startsWith("clarification."))
      .map((e) => e.payload)
      .join(" ");
    expect(payloads).not.toContain("audience");
    expect(payloads).not.toContain("owner@example.test");
  });
});
