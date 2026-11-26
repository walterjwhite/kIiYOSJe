/**
 * The same message delivered twice at once: two mailboxes that both received it, polled in
 * parallel. Both pass the duplicate check before either is stored. Found in real use as
 * "UNIQUE constraint failed: signals.dedupe_key" errors. The second copy must be a duplicate,
 * not an error, and must leave nothing behind.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NewSignal } from "@mind/core";
import * as schema from "@mind/core";
import { directions, events, signals, thoughts } from "@mind/core";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Runs while the first copy is being classified: the window in which the second is stored.
let duringClassify: () => void = () => {};
vi.mock("./classify.js", () => ({
  classify: async () => {
    duringClassify();
    return {
      confidence: 0.1,
      intent: "ask",
      signalKind: "question",
      urgency: "low",
      commitment: null,
      commitmentDueDate: null,
      escalateBy: null,
      sensitiveTopics: [],
      answerable: false,
      answerBlocker: null,
    };
  },
}));

const { AdapterRegistry } = await import("./adapter-registry.js");
const { ingest } = await import("./ingest.js");
const { deferSignal } = await import("./deferral.js");

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

function openTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  db.insert(directions)
    .values({
      id: "d1",
      name: "d1",
      scopeKind: "person",
      scopeValue: "pat@example.test",
      posture: "surface",
      standard: "Show me.",
      autonomy: "observe",
      confidenceMin: 0.5,
    })
    .run();
  return db;
}

const message = (adapter: string, externalId: string): NewSignal => ({
  adapter,
  externalId,
  dedupeId: "<same-message@example.test>",
  threadId: null,
  sender: "pat@example.test",
  recipients: ["me@example.test"],
  kind: "email",
  subject: "Venue",
  body: "Can you confirm the venue?",
  receivedAt: new Date("2026-11-20T09:00:00.000Z"),
  urgencyHint: null,
});

beforeEach(() => {
  process.env["MIND_CONFIG_DIR"] = "/nonexistent-mind-race-config";
  duringClassify = () => {};
});

describe("the same message delivered twice at once", () => {
  it("stores it once, and the second copy is a duplicate with nothing left behind", async () => {
    const db = openTestDb();
    duringClassify = () => {
      duringClassify = () => {};
      // The other mailbox's copy lands while this one is being classified.
      db.insert(signals)
        .values({
          id: "other-copy",
          adapter: "gmail:b",
          externalId: "b-1",
          sender: "pat@example.test",
          recipients: "[]",
          kind: "email",
          body: "Can you confirm the venue?",
          receivedAt: "2026-11-20T09:00:00.000Z",
          disposition: "promoted",
          dedupeKey: "<same-message@example.test>",
        })
        .run();
    };
    const result = await ingest(db, message("gmail:a", "a-1"), new AdapterRegistry());
    expect(result.disposition).toBe("duplicate");
    expect(
      db
        .select()
        .from(signals)
        .all()
        .map((s) => s.id),
    ).toEqual(["other-copy"]);
    expect(db.select().from(thoughts).all()).toHaveLength(0);
    expect(
      db
        .select()
        .from(events)
        .all()
        .filter((e) => e.kind === "signal.processed"),
    ).toHaveLength(0);
  });

  it("does not fail when a copy is deferred under a key another copy already has", () => {
    const db = openTestDb();
    const input = {
      signal: message("gmail:a", "a-1"),
      normalizedBody: "Can you confirm the venue?",
      dedupeKey: "<same-message@example.test>",
      directionId: null,
      reason: "http_503",
      attempt: 1,
    };
    const first = deferSignal(db, input);
    const second = deferSignal(db, { ...input, signal: message("gmail:b", "b-1") });
    expect(first.disposition).toBe("new");
    expect(second.disposition).toBe("duplicate");
    expect(db.select().from(signals).all()).toHaveLength(1);
    expect(
      db
        .select()
        .from(events)
        .all()
        .filter((e) => e.kind === "signal.deferred"),
    ).toHaveLength(1);
  });
});
