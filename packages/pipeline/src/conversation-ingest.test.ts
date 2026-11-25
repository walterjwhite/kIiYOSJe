import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { eq } from "drizzle-orm";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import * as schema from "@mind/core";
import { actions, goalConversations, goalQuestions, signals, thoughts } from "@mind/core";
import type { NewSignal } from "@mind/core";
import { AdapterRegistry } from "./adapter-registry.js";
import { startConversation } from "./conversation.js";
import { ingest } from "./ingest.js";

// No real model: an unreachable provider would make these tests slow and environment-dependent.
vi.mock("@mind/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mind/core")>();
  return { ...actual, aiConfigured: () => false };
});

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);
function openDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return db;
}

const classifier = {
  confidence: 0.95,
  intent: "reply",
  signalKind: "task" as const,
  urgency: "low" as const,
  commitment: null,
  commitmentDueDate: null,
  escalateBy: null,
  sensitiveTopics: [],
  answerable: true,
  answerBlocker: null,
};

const OWNER = "owner@example.test";

function seed(db: ReturnType<typeof openDb>) {
  db.insert(thoughts).values({ id: "g", title: "Clarify it", state: "goal" }).run();
  db.insert(signals)
    .values({
      id: "anchor",
      adapter: "mail",
      externalId: "ext-anchor",
      threadId: "t1",
      sender: OWNER,
      recipients: "[]",
      kind: "email",
      body: "Vague.",
      receivedAt: "2026-02-01T00:00:00.000Z",
      disposition: "escalated",
      thoughtId: "g",
      dedupeKey: "anchor",
    })
    .run();
  db.insert(goalQuestions)
    .values({ id: "q1", thoughtId: "g", text: "Who is the audience?", status: "asked" })
    .run();
  const id = startConversation(db, {
    thoughtId: "g",
    signalId: "anchor",
    adapter: "mail",
    account: null,
    threadId: "t1",
    counterpart: OWNER,
  });
  db.update(goalConversations)
    .set({ createdAt: "2026-02-01T00:00:00.000Z" })
    .where(eq(goalConversations.id, id ?? ""))
    .run();
}

const incoming = (externalId: string, body: string): NewSignal => ({
  adapter: "mail",
  externalId,
  threadId: "t1",
  sender: OWNER,
  recipients: [],
  kind: "email",
  subject: "Re: Ticket",
  body,
  receivedAt: new Date("2026-02-02T00:00:00.000Z"),
  urgencyHint: null,
});

describe("ingest and conversations", () => {
  it("lets the conversation take a thank-you: one signal, handled, no draft, no Thought", async () => {
    const db = openDb();
    seed(db);
    const before = db.select().from(thoughts).all().length;
    const result = await ingest(db, incoming("r1", "Thanks!"), new AdapterRegistry(), {
      classifierOutput: classifier,
      linkOutput: null,
    });
    expect(result.reason).toBe("conversation: closing");
    expect(result.disposition).toBe("absorbed");
    expect(
      db
        .select()
        .from(signals)
        .all()
        .filter((s) => s.externalId === "r1"),
    ).toHaveLength(1);
    expect(db.select().from(actions).all()).toHaveLength(0);
    expect(db.select().from(thoughts).all()).toHaveLength(before);
    expect(db.select().from(goalConversations).get()?.state).toBe("done");
  });

  it("does not take the same reply twice", async () => {
    const db = openDb();
    seed(db);
    await ingest(db, incoming("r1", "Thanks!"), new AdapterRegistry(), {
      classifierOutput: classifier,
      linkOutput: null,
    });
    const again = await ingest(db, incoming("r1", "Thanks!"), new AdapterRegistry(), {
      classifierOutput: classifier,
      linkOutput: null,
    });
    expect(again.disposition).toBe("duplicate");
    expect(
      db
        .select()
        .from(signals)
        .all()
        .filter((s) => s.externalId === "r1"),
    ).toHaveLength(1);
  });

  it("passes an unexpected reply to the normal pipeline, and the conversation goes manual", async () => {
    const db = openDb();
    seed(db);
    const result = await ingest(
      db,
      incoming("r2", "Actually, can we meet to talk about scope?"),
      new AdapterRegistry(),
      {
        classifierOutput: classifier,
      },
    );
    // Handled by the ordinary decision, not by the conversation.
    expect(result.reason).not.toContain("conversation");
    expect(result.signalId).not.toBeNull();
    expect(db.select().from(goalConversations).get()).toMatchObject({
      state: "manual",
      stateReason: "unexpected_reply",
    });
  });

  it("leaves other senders' messages in the thread to the normal pipeline", async () => {
    const db = openDb();
    seed(db);
    const other = { ...incoming("r3", "Thanks!"), sender: "else@example.test" };
    const result = await ingest(db, other, new AdapterRegistry(), {
      classifierOutput: classifier,
      linkOutput: null,
    });
    expect(result.reason).not.toContain("conversation");
    expect(db.select().from(goalConversations).get()?.state).toBe("auto");
  });
});
