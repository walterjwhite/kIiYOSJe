import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

const askMock = vi.hoisted(() => vi.fn());

vi.mock("@mind/pipeline", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mind/pipeline")>();
  return { ...actual, askCharter: askMock };
});

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-ch-ask-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-ch-ask-data-"));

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

type App = ReturnType<typeof buildApp>;
type Db = ReturnType<typeof appAndDb>["db"];

const headers = () => ({
  Authorization: `Bearer ${auth.getToken()}`,
  "Content-Type": "application/json",
});

async function newGoal(app: App): Promise<string> {
  const res = await app.request("/thoughts", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      title: "Ship the release notes",
      body: "weekly, for platform readers",
      directionId: null,
      state: "goal",
    }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function newCharter(app: App, thoughtId: string): Promise<string> {
  const res = await app.request(`/thoughts/${thoughtId}/charters`, {
    method: "POST",
    headers: headers(),
    body: "{}",
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

const ask = (app: App, thoughtId: string, charterId: string, body: unknown = {}) =>
  app.request(`/thoughts/${thoughtId}/charters/${charterId}/ask`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify(body),
  });

const draft = {
  name: "Release notes",
  scope: { kind: "topic", value: "release notes" },
  posture: "draft",
  autonomy: "observe",
  confidenceMin: 0.7,
  standard: "Answer release-note questions briefly and link the changelog.",
};

const readCharter = async (app: App, thoughtId: string, charterId: string) => {
  const res = await app.request(`/thoughts/${thoughtId}/charters/${charterId}`, {
    headers: headers(),
  });
  return (await res.json()) as {
    status: string;
    questionCount: number;
    turns: { author: string; kind: string; text: string }[];
    draft: unknown;
  };
};

const eventKinds = (db: Db) =>
  db
    .select()
    .from(schema.events)
    .all()
    .map((e) => e.kind);

describe("POST /thoughts/:id/charters/:charterId/ask", () => {
  beforeEach(() => {
    askMock.mockReset();
  });

  it("stores a model question as a turn and bumps the question count", async () => {
    const { app } = appAndDb();
    const thoughtId = await newGoal(app);
    const charterId = await newCharter(app, thoughtId);
    askMock.mockResolvedValue({ action: "question", question: "Who reads these notes?" });

    const res = await ask(app, thoughtId, charterId);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      action: "question",
      question: "Who reads these notes?",
      questionCount: 1,
      status: "collecting",
    });

    const charter = await readCharter(app, thoughtId, charterId);
    expect(charter.questionCount).toBe(1);
    expect(charter.turns).toHaveLength(1);
    expect(charter.turns[0]).toMatchObject({
      author: "model",
      kind: "question",
      text: "Who reads these notes?",
    });
  });

  it("gives the model the goal, its notes and the questions already asked", async () => {
    const { app } = appAndDb();
    const thoughtId = await newGoal(app);
    const charterId = await newCharter(app, thoughtId);
    askMock.mockResolvedValue({ action: "question", question: "Next?" });

    await ask(app, thoughtId, charterId, { proposeNow: true });

    const input = askMock.mock.calls[0]?.[0] as {
      goalTitle: string;
      goalBody: string;
      questionCount: number;
      proposeNow: boolean;
    };
    expect(input.goalTitle).toBe("Ship the release notes");
    expect(input.goalBody).toBe("weekly, for platform readers");
    expect(input.questionCount).toBe(0);
    expect(input.proposeNow).toBe(true);
  });

  it("stores a proposal and supersedes the pending one when the charter changes", async () => {
    const { app, db } = appAndDb();
    const thoughtId = await newGoal(app);
    const charterId = await newCharter(app, thoughtId);

    askMock.mockResolvedValue({ action: "proposal", draft });
    const first = await ask(app, thoughtId, charterId);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ action: "proposal", status: "proposed" });

    const stored = await readCharter(app, thoughtId, charterId);
    expect(stored.status).toBe("proposed");
    expect(stored.draft).toEqual(draft);

    const proposalEvents = db
      .select()
      .from(schema.events)
      .all()
      .filter((e) => e.kind === "direction.proposal");
    expect(proposalEvents).toHaveLength(1);
    const payload = JSON.parse(proposalEvents[0]?.payload ?? "{}") as {
      source: string;
      charterId: string;
      evidence: { total: number };
    };
    expect(payload.source).toBe("charter");
    expect(payload.charterId).toBe(charterId);
    expect(payload.evidence.total).toBe(0);

    // A second draft supersedes the first immediately, with no cooldown.
    askMock.mockResolvedValue({
      action: "proposal",
      draft: { ...draft, name: "Release notes v2" },
    });
    const second = await ask(app, thoughtId, charterId);
    expect(second.status).toBe(200);

    const resolved = db
      .select()
      .from(schema.events)
      .all()
      .filter((e) => e.kind === "direction.proposal.resolved");
    expect(resolved).toHaveLength(1);
    expect(JSON.parse(resolved[0]?.payload ?? "{}")).toMatchObject({ resolution: "superseded" });
  });

  it("keeps an insufficient answer as a model note without counting a question", async () => {
    const { app, db } = appAndDb();
    const thoughtId = await newGoal(app);
    const charterId = await newCharter(app, thoughtId);
    askMock.mockResolvedValue({ action: "insufficient", missing: "no audience is named" });

    const res = await ask(app, thoughtId, charterId);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      action: "insufficient",
      missing: "no audience is named",
      status: "collecting",
    });

    const charter = await readCharter(app, thoughtId, charterId);
    expect(charter.questionCount).toBe(0);
    expect(charter.turns[0]).toMatchObject({ author: "model", kind: "note" });

    // The event records that it happened, not what it said.
    const event = db
      .select()
      .from(schema.events)
      .all()
      .find((e) => e.kind === "charter.insufficient");
    expect(event?.payload).not.toContain("no audience is named");
  });

  it("leaves the charter untouched and records the failure when the model fails", async () => {
    const { app, db } = appAndDb();
    const thoughtId = await newGoal(app);
    const charterId = await newCharter(app, thoughtId);
    askMock.mockRejectedValueOnce(new Error("connection refused"));

    const res = await ask(app, thoughtId, charterId);
    expect(res.status).toBe(502);
    // The reason is a safe class of failure, never text the call carried, so the
    // operator can tell an unreachable model from an unusable answer.
    const failure = (await res.json()) as {
      error: string;
      reason: { type: string; code?: string };
    };
    expect(failure.reason.type).toBe("Error");
    expect(failure.error).toContain("Error");
    expect(failure.error).not.toContain("connection refused");
    expect(eventKinds(db)).toContain("charter.turn_failed");

    const afterFailure = await readCharter(app, thoughtId, charterId);
    expect(afterFailure.questionCount).toBe(0);
    expect(afterFailure.turns).toHaveLength(0);

    // It can be retried, and the retry lands the question.
    askMock.mockResolvedValueOnce({ action: "question", question: "Who reads this?" });
    const retry = await ask(app, thoughtId, charterId);
    expect(retry.status).toBe(200);
    expect((await readCharter(app, thoughtId, charterId)).turns).toHaveLength(1);
  });

  it("reports a missing provider instead of writing a turn", async () => {
    const { app } = appAndDb();
    const thoughtId = await newGoal(app);
    const charterId = await newCharter(app, thoughtId);
    askMock.mockResolvedValue(null);

    const res = await ask(app, thoughtId, charterId);
    expect(res.status).toBe(503);
    expect((await readCharter(app, thoughtId, charterId)).turns).toHaveLength(0);
  });

  it("refuses to ask on a charter the operator already decided", async () => {
    const { app } = appAndDb();
    const thoughtId = await newGoal(app);
    const charterId = await newCharter(app, thoughtId);

    askMock.mockResolvedValue({ action: "proposal", draft });
    await ask(app, thoughtId, charterId);
    const accepted = await app.request(`/thoughts/${thoughtId}/charters/${charterId}/accept`, {
      method: "POST",
      headers: headers(),
      body: "{}",
    });
    expect(accepted.status).toBe(200);

    const res = await ask(app, thoughtId, charterId);
    expect(res.status).toBe(409);
    expect(askMock).toHaveBeenCalledTimes(1);
  });
});
