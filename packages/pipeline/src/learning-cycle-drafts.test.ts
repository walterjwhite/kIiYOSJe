import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@mind/core";
import { actions, events, newId, signals } from "@mind/core";
import { MAX_DRAFTS_PER_RUN, runLearningCycle } from "./learning-cycle.js";
import { runLearningLoop, type DirectionProposal } from "./learning-loop.js";

const state = vi.hoisted(() => ({
  configured: false,
  prompts: [] as string[],
  reply: undefined as unknown,
}));

vi.mock("@mind/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mind/core")>();
  return { ...actual, aiConfigured: () => state.configured };
});

vi.mock("./model.js", () => ({
  generateStructured: async (_schema: unknown, req: { prompt: string }) => {
    state.prompts.push(req.prompt);
    return state.reply;
  },
  generateReply: async () => "An explanation.",
}));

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
type Db = ReturnType<typeof openDb>;

const NOW = new Date("2026-03-10T12:00:00.000Z");
const RECENT = "2026-03-08T12:00:00.000Z";

/** Three catch-all messages from `sender`; the first `replied` of them were answered. */
function seedSender(db: Db, sender: string, replied: number) {
  for (let i = 0; i < 3; i += 1) {
    const id = `${sender}-${i}`;
    db.insert(signals)
      .values({
        id,
        adapter: "t",
        externalId: id,
        sender,
        recipients: "[]",
        kind: "email",
        subject: `Hello ${i}`,
        body: "Please confirm.",
        receivedAt: RECENT,
        disposition: "escalated",
        directionId: null,
        dedupeKey: id,
      })
      .run();
    if (i < replied) {
      db.insert(actions)
        .values({
          id: `a-${id}`,
          signalId: id,
          kind: "reply",
          payload: JSON.stringify({ body: "Confirmed, thanks.", to: [sender] }),
          status: "sent",
          adapter: "t",
        })
        .run();
    }
  }
}

const proposals = (db: Db) =>
  db
    .select()
    .from(events)
    .all()
    .filter((e) => e.kind === "direction.proposal")
    .map((e) => ({ id: e.id, ...(JSON.parse(e.payload) as DirectionProposal) }));

beforeEach(() => {
  state.configured = false;
  state.prompts.length = 0;
  state.reply = undefined;
});

describe("the learning run drafts a Direction for a sender with no rule", () => {
  it("proposes a reviewable Direction from how the messages were handled, not just the sender", async () => {
    const db = openDb();
    seedSender(db, "vendor@example.test", 2);
    await runLearningCycle(db, "manual", NOW);

    const [p] = proposals(db);
    expect(p).toMatchObject({ kind: "new", field: "direction", draftedBy: "rules" });
    expect(p?.proposedValue).toMatchObject({
      scope: { kind: "person", value: "vendor@example.test" },
      posture: "draft",
      autonomy: "observe",
    });
    expect(p?.rationale).toContain("replied to 2");
    expect(p?.evidence.total).toBe(3);
    // It cites the messages by id and carries none of their text.
    expect(p?.signalIds).toHaveLength(3);
    expect(JSON.stringify(p?.signalIds)).not.toContain("Please confirm");
  });

  it("uses the model's wording when one is configured, still observe-only", async () => {
    state.configured = true;
    state.reply = {
      name: "Vendor confirmations",
      posture: "draft",
      standard: "Confirm in one line.",
    };
    const db = openDb();
    seedSender(db, "vendor@example.test", 3);
    await runLearningCycle(db, "manual", NOW);

    const [p] = proposals(db);
    expect(p?.draftedBy).toBe("model");
    expect(p?.proposedValue).toMatchObject({
      name: "Vendor confirmations",
      autonomy: "observe",
    });
    expect(state.prompts[0]).toContain("Confirmed, thanks.");
  });

  it("does not suggest the same sender again while one is pending or after it was rejected", async () => {
    const db = openDb();
    seedSender(db, "vendor@example.test", 2);
    await runLearningCycle(db, "manual", NOW);
    await runLearningCycle(db, "manual", NOW);
    expect(proposals(db)).toHaveLength(1);

    const only = proposals(db)[0];
    db.insert(events)
      .values({
        id: newId(),
        actor: "user",
        kind: "direction.proposal.resolved",
        payload: JSON.stringify({ proposalEventId: only?.id, resolution: "rejected" }),
      })
      .run();
    await runLearningCycle(db, "manual", NOW);
    expect(proposals(db)).toHaveLength(1);
  });

  it("replaces an older suggestion that only named the sender, so there is one to review", async () => {
    const db = openDb();
    seedSender(db, "vendor@example.test", 2);
    runLearningLoop(db, { now: NOW });
    const [old] = proposals(db);
    expect(old?.field).toBe("scope.value");

    await runLearningCycle(db, "manual", NOW);
    const all = proposals(db);
    expect(all).toHaveLength(2);
    const resolutions = db
      .select()
      .from(events)
      .all()
      .filter((e) => e.kind === "direction.proposal.resolved")
      .map((e) => JSON.parse(e.payload) as { proposalEventId: string; resolution: string });
    expect(resolutions).toEqual([{ proposalEventId: old?.id, resolution: "superseded" }]);
  });

  it("drafts at most a few senders per run and leaves the rest for the next one", async () => {
    const db = openDb();
    for (let i = 0; i < MAX_DRAFTS_PER_RUN + 2; i += 1) seedSender(db, `s${i}@example.test`, 1);
    await runLearningCycle(db, "manual", NOW);
    expect(proposals(db)).toHaveLength(MAX_DRAFTS_PER_RUN);

    await runLearningCycle(db, "manual", NOW);
    expect(proposals(db)).toHaveLength(MAX_DRAFTS_PER_RUN + 2);
  });
});
