import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { actions, charters, directions, events, signals, thoughts } from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

const draftMock = vi.hoisted(() => vi.fn());

vi.mock("@mind/pipeline", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mind/pipeline")>();
  return { ...actual, draft: draftMock };
});

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-steer-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-steer-data-"));

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

function appAndDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return { db, app: buildApp(db, new AdapterRegistry()) };
}

type App = ReturnType<typeof appAndDb>["app"];
type Db = ReturnType<typeof appAndDb>["db"];

const headers = () => ({
  Authorization: `Bearer ${auth.getToken()}`,
  "Content-Type": "application/json",
});

let n = 0;

function seed(
  db: Db,
  over: { thoughtState?: string; actionStatus?: string; charterTurns?: unknown[] } = {},
) {
  const actionId = `a${++n}`;
  const directionId = `d${++n}`;
  const thoughtId = `t${++n}`;
  const signalId = `s${++n}`;

  db.insert(directions)
    .values({
      id: directionId,
      name: "Vendors",
      scopeKind: "topic",
      scopeValue: "vendors",
      posture: "draft",
      standard: "Be brief.",
      autonomy: "observe",
      confidenceMin: 0.5,
      enabled: true,
      version: 1,
    })
    .run();

  db.insert(thoughts)
    .values({
      id: thoughtId,
      title: "Vendor renewals",
      state: over.thoughtState ?? "goal",
      directionId,
    })
    .run();

  db.insert(signals)
    .values({
      id: signalId,
      adapter: "test",
      externalId: signalId,
      sender: "alice@example.com",
      recipients: "[]",
      kind: "email",
      body: "Can you renew the contract by Friday?",
      receivedAt: new Date().toISOString(),
      disposition: "promoted",
      directionId,
      thoughtId,
      signalKind: "question",
      dedupeKey: signalId,
    })
    .run();

  db.insert(actions)
    .values({
      id: actionId,
      thoughtId,
      signalId,
      kind: "reply",
      payload: JSON.stringify({
        to: ["alice@example.com"],
        body: "On it.",
        threadId: null,
        replyToExternalId: signalId,
      }),
      status: over.actionStatus ?? "proposed",
      adapter: "test",
    })
    .run();

  if (over.charterTurns) {
    db.insert(charters)
      .values({
        id: `c${n}`,
        thoughtId,
        status: "collecting",
        turns: JSON.stringify(over.charterTurns),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .run();
  }

  return { actionId, thoughtId, signalId };
}

function steer(app: App, actionId: string, note: string) {
  return app.request(`/actions/${actionId}/steer`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ note }),
  });
}

beforeEach(() => {
  draftMock.mockReset();
});

describe("POST /actions/:id/steer", () => {
  it("regenerates the body, keeps the action proposed, and records a hash not the note", async () => {
    const { db, app } = appAndDb();
    const { actionId } = seed(db, {
      charterTurns: [
        {
          at: "2026-11-01T00:00:00.000Z",
          author: "operator",
          kind: "answer",
          text: "always name the renewal date",
        },
      ],
    });
    draftMock.mockResolvedValue("Happy to — the renewal date is 3 December.");

    const res = await steer(app, actionId, "Ask for the invoice number");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      body: string;
      repeatSteers: number;
      goalId: string | null;
    };
    expect(body.body).toContain("renewal date");
    expect(body.repeatSteers).toBe(1);
    expect(body.goalId).not.toBeNull();

    const row = db.select().from(actions).all()[0];
    expect(row?.status).toBe("proposed");
    expect(JSON.parse(row?.payload ?? "{}").body).toContain("renewal date");

    const steers = db
      .select()
      .from(events)
      .all()
      .filter((e) => e.kind === "action.steer");
    expect(steers).toHaveLength(1);
    // The note guides one draft; the audit log keeps only a fingerprint.
    expect(steers[0]?.payload).not.toContain("invoice number");
    expect(JSON.parse(steers[0]?.payload ?? "{}")).toHaveProperty("noteHash");

    // The charter's answers reach the drafter, and the note is this call only.
    expect(draftMock).toHaveBeenCalledWith(
      expect.objectContaining({
        steer: "Ask for the invoice number",
        charter: expect.stringContaining("always name the renewal date"),
      }),
    );
  });

  it("counts an identical note again, so the extension can offer promotion", async () => {
    const { db, app } = appAndDb();
    const { actionId } = seed(db);
    draftMock.mockResolvedValue("Shorter reply.");

    const first = (await (await steer(app, actionId, "be shorter")).json()) as {
      repeatSteers: number;
    };
    const second = (await (await steer(app, actionId, "Be  shorter")).json()) as {
      repeatSteers: number;
    };
    const other = (await (await steer(app, actionId, "be warmer")).json()) as {
      repeatSteers: number;
    };

    expect(first.repeatSteers).toBe(1);
    // Whitespace and case do not make a note different.
    expect(second.repeatSteers).toBe(2);
    expect(other.repeatSteers).toBe(1);
  });

  it("refuses an action that is not proposed, and an empty note", async () => {
    const { db, app } = appAndDb();
    const sent = seed(db, { actionStatus: "sent" });
    draftMock.mockResolvedValue("x");
    expect((await steer(app, sent.actionId, "shorter")).status).toBe(409);

    const proposed = seed(db);
    const res = await steer(app, proposed.actionId, "   ");
    expect(res.status).toBe(400);
    expect(draftMock).not.toHaveBeenCalled();
  });

  it("leaves the draft unchanged when the model cannot be reached", async () => {
    const { db, app } = appAndDb();
    const { actionId } = seed(db);
    draftMock.mockResolvedValue(null);

    const res = await steer(app, actionId, "be shorter");
    expect(res.status).toBe(502);

    const row = db.select().from(actions).all()[0];
    expect(JSON.parse(row?.payload ?? "{}").body).toBe("On it.");
    expect(
      db
        .select()
        .from(events)
        .all()
        .filter((e) => e.kind === "action.steer"),
    ).toHaveLength(0);
  });
});
