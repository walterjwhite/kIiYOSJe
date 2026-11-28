import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { digestRouter } from "./routes/digest.js";
import { buildSummaryInput } from "./routes/summary.js";
import { buildSummary } from "./summary-text.js";

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

// Local times: 2026-11-25 is a Wednesday.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute);

let now = at(24, 17, 30);

beforeEach(() => {
  process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-ts-config-"));
  process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-ts-data-"));
  now = at(24, 17, 30);
});

function setup() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  const app = new Hono();
  app.route("/digest", digestRouter(db, { summarize: async () => null, now: () => now }));
  return { db, app };
}
type S = ReturnType<typeof setup>;

interface Item {
  id: string;
  kind: string;
  level: string;
  title: string;
  goalTitle: string | null;
}
const items = async (app: S["app"]) =>
  ((await (await app.request("/digest")).json()) as { timeSensitive: Item[] }).timeSensitive;

function meeting(db: S["db"], id: string, start: Date, subject: string) {
  db.insert(schema.signals)
    .values({
      id,
      adapter: "calendar",
      externalId: id,
      sender: "cal",
      recipients: "[]",
      kind: "event",
      subject,
      body: `Event: ${subject}\nStarts: ${start.toISOString()}\nEnds: ${new Date(start.getTime() + 3_600_000).toISOString()}`,
      receivedAt: new Date(now.getTime() - 86_400_000).toISOString(),
      disposition: "absorbed",
      dedupeKey: id,
    })
    .run();
}

function expiredConversation(db: S["db"], id: string) {
  db.insert(schema.thoughts)
    .values({ id: `t-${id}`, title: "Book the venue", state: "goal" })
    .run();
  db.insert(schema.goalConversations)
    .values({
      id,
      thoughtId: `t-${id}`,
      adapter: "gmail",
      threadId: "th1",
      counterpart: "pat@example.com",
      state: "expired",
      stateReason: "expired",
      lastMessageAt: new Date(now.getTime() - 4 * 86_400_000).toISOString(),
      updatedAt: new Date(now.getTime() - 3_600_000).toISOString(),
    })
    .run();
}

describe("/digest time-sensitive items", () => {
  it("is empty when nothing is pending", async () => {
    expect(await items(setup().app)).toEqual([]);
  });

  it("shows tomorrow's 8 AM meeting at the end of today, and not a mid-morning one", async () => {
    const { db, app } = setup();
    meeting(db, "m8", at(25, 8), "Standup");
    meeting(db, "m11", at(25, 11), "Review");
    expect((await items(app)).map((i) => i.title)).toEqual(["Standup"]);

    now = at(25, 9);
    expect((await items(app)).map((i) => i.title)).toEqual(["Review"]);
  });

  it("shows an expired conversation, and a Thought past its deadline first", async () => {
    const { db, app } = setup();
    expiredConversation(db, "c1");
    db.insert(schema.thoughts)
      .values({
        id: "late",
        title: "Send the form",
        state: "active",
        escalateBy: new Date(now.getTime() - 3_600_000).toISOString(),
      })
      .run();
    const found = await items(app);
    expect(found.map((i) => [i.kind, i.level, i.goalTitle])).toEqual([
      ["thought", "overdue", "Send the form"],
      ["conversation", "soon", "Book the venue"],
    ]);
  });

  it("does not show a closed Thought, or one due next week", async () => {
    const { db, app } = setup();
    db.insert(schema.thoughts)
      .values([
        { id: "a", title: "Done", state: "closed", escalateBy: now.toISOString() },
        {
          id: "b",
          title: "Later",
          state: "active",
          escalateBy: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
        },
      ])
      .run();
    expect(await items(app)).toEqual([]);
  });

  it("hides an item once dismissed, and leaves the meeting itself alone", async () => {
    const { db, app } = setup();
    meeting(db, "m8", at(25, 8), "Standup");
    const res = await app.request("/digest/dismiss", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: ["meeting:m8"] }),
    });
    expect(res.status).toBe(200);
    expect(await items(app)).toEqual([]);
    expect(db.select().from(schema.signals).all()).toHaveLength(1);
  });

  it("rejects an empty or oversized dismissal", async () => {
    const { app } = setup();
    const post = (ids: unknown) =>
      app.request("/digest/dismiss", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
    expect((await post([])).status).toBe(400);
    expect((await post(Array.from({ length: 51 }, (_, i) => `x${i}`))).status).toBe(400);
  });
});

describe("the spoken summary says the same thing", () => {
  it("reads out tomorrow's early meeting, and leaves it out once dismissed", async () => {
    const { db, app } = setup();
    meeting(db, "m8", at(25, 8), "Standup");

    const spoken = buildSummary(buildSummaryInput(db, now), "neutral");
    expect(spoken).toContain("Time-sensitive: 1 item.");
    expect(spoken).toContain("Meeting: Standup.");

    await app.request("/digest/dismiss", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: ["meeting:m8"] }),
    });
    expect(buildSummary(buildSummaryInput(db, now), "neutral")).not.toContain("Time-sensitive");
  });
});

describe("a reply that failed to send", () => {
  it("is shown in the Digest so it is not lost, and leaves once dismissed", async () => {
    const { db, app } = setup();
    db.insert(schema.signals)
      .values({
        id: "s1",
        adapter: "gmail",
        externalId: "e1",
        sender: "pat@example.test",
        recipients: "[]",
        kind: "email",
        subject: "Venue",
        body: "Can you confirm?",
        receivedAt: now.toISOString(),
        disposition: "absorbed",
        dedupeKey: "k1",
      })
      .run();
    db.insert(schema.actions)
      .values({
        id: "a1",
        signalId: "s1",
        kind: "reply",
        payload: "{}",
        status: "failed",
        adapter: "gmail",
        createdAt: new Date(now.getTime() - 3_600_000).toISOString(),
      })
      .run();
    const found = await items(app);
    expect(found).toEqual([
      expect.objectContaining({
        id: "send:a1",
        kind: "send",
        level: "now",
        title: "Reply to: Venue",
      }),
    ]);
    await app.request("/digest/dismiss", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: ["send:a1"] }),
    });
    expect(await items(app)).toEqual([]);
  });
});

describe("the Digest asks the calendar what is still on", () => {
  it("leaves out a meeting the calendar's last poll no longer has", async () => {
    const sqlite = new Database(":memory:");
    sqlite.pragma("foreign_keys = ON");
    const db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder: MIGRATIONS_DIR });
    let keys: string[] = [];
    const app = new Hono();
    app.route(
      "/digest",
      digestRouter(db, {
        summarize: async () => null,
        now: () => now,
        calendar: () => ({
          at: now.toISOString(),
          from: now.toISOString(),
          to: new Date(now.getTime() + 24 * 3_600_000).toISOString(),
          sources: ["default:primary"],
          eventKeys: keys,
        }),
      }),
    );
    const start = at(25, 8);
    db.insert(schema.signals)
      .values({
        id: "m8",
        adapter: "calendar",
        externalId: `calendar:default:primary:e1:${start.toISOString()}`,
        threadId: "default:primary",
        sender: "cal",
        recipients: "[]",
        kind: "event",
        subject: "Standup",
        body: `Event: Standup\nStarts: ${start.toISOString()}\nEnds: ${new Date(start.getTime() + 3_600_000).toISOString()}`,
        receivedAt: now.toISOString(),
        disposition: "absorbed",
        dedupeKey: "m8",
      })
      .run();

    expect((await items(app)).map((i) => i.title)).toEqual([]);
    keys = [`calendar:default:primary:e1:${start.toISOString()}`];
    expect((await items(app)).map((i) => i.title)).toEqual(["Standup"]);
  });
});
