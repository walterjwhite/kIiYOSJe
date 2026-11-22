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
import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-ch-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-ch-data-"));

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

const headers = () => ({
  Authorization: `Bearer ${auth.getToken()}`,
  "Content-Type": "application/json",
});

/** A goal Thought, created through the API like the extension does. */
async function newThought(app: App, state: "goal" | "seedling" = "goal"): Promise<string> {
  const res = await app.request("/thoughts", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      title: "Ship the release notes",
      body: "operator notes stay here",
      directionId: null,
      state,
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

const draft = {
  name: "Release notes",
  scope: { kind: "topic", value: "release notes" },
  posture: "draft",
  autonomy: "observe",
  standard: "Answer release-note questions briefly and link the changelog.",
};

describe("POST /thoughts/:id/charters", () => {
  it("refuses a thought that is not a goal", async () => {
    const { app } = appAndDb();
    const id = await newThought(app, "seedling");
    const res = await app.request(`/thoughts/${id}/charters`, {
      method: "POST",
      headers: headers(),
      body: "{}",
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toMatch(/goal/);
  });

  it("404s for a thought that does not exist", async () => {
    const { app } = appAndDb();
    const res = await app.request("/thoughts/nope/charters", {
      method: "POST",
      headers: headers(),
      body: "{}",
    });
    expect(res.status).toBe(404);
  });

  it("creates a collecting charter without touching the thought body", async () => {
    const { db, app } = appAndDb();
    const thoughtId = await newThought(app);
    const charterId = await newCharter(app, thoughtId);

    const list = (await (
      await app.request(`/thoughts/${thoughtId}/charters`, { headers: headers() })
    ).json()) as { id: string; status: string; questionCount: number; turns: unknown[] }[];

    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe(charterId);
    expect(list[0]?.status).toBe("collecting");
    expect(list[0]?.questionCount).toBe(0);
    expect(list[0]?.turns).toEqual([]);
    expect(db.select().from(schema.thoughts).all()[0]?.body).toBe("operator notes stay here");
  });

  it("keeps the previous charter when a second one starts", async () => {
    const { app } = appAndDb();
    const thoughtId = await newThought(app);
    await newCharter(app, thoughtId);
    await newCharter(app, thoughtId);

    const list = (await (
      await app.request(`/thoughts/${thoughtId}/charters`, { headers: headers() })
    ).json()) as unknown[];
    expect(list).toHaveLength(2);
  });

  it("deletes charters with their thought", async () => {
    const { db, app } = appAndDb();
    const thoughtId = await newThought(app);
    await newCharter(app, thoughtId);

    db.delete(schema.thoughts).where(eq(schema.thoughts.id, thoughtId)).run();
    expect(db.select().from(schema.charters).all()).toHaveLength(0);
  });
});

describe("charter turns and the question cap", () => {
  async function turn(
    app: App,
    thoughtId: string,
    charterId: string,
    body: { text: string; author?: string; kind?: string },
  ) {
    return app.request(`/thoughts/${thoughtId}/charters/${charterId}/turns`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    });
  }

  it("accepts three model questions and refuses a fourth", async () => {
    const { app } = appAndDb();
    const thoughtId = await newThought(app);
    const charterId = await newCharter(app, thoughtId);

    for (let i = 1; i <= 3; i++) {
      const res = await turn(app, thoughtId, charterId, {
        text: `question ${i}`,
        author: "model",
        kind: "question",
      });
      expect(res.status).toBe(200);
    }

    const fourth = await turn(app, thoughtId, charterId, {
      text: "question 4",
      author: "model",
      kind: "question",
    });
    expect(fourth.status).toBe(422);
    expect(await fourth.json()).toEqual({ error: "question cap reached", max: 3 });

    const view = (await (
      await app.request(`/thoughts/${thoughtId}/charters/${charterId}`, { headers: headers() })
    ).json()) as { questionCount: number; turns: { text: string }[] };

    expect(view.questionCount).toBe(3);
    expect(view.turns.map((t) => t.text)).toEqual(["question 1", "question 2", "question 3"]);
  });

  it("does not count operator notes against the cap", async () => {
    const { app } = appAndDb();
    const thoughtId = await newThought(app);
    const charterId = await newCharter(app, thoughtId);

    for (let i = 0; i < 5; i++) {
      const res = await turn(app, thoughtId, charterId, { text: `note ${i}` });
      expect(res.status).toBe(200);
    }
    const view = (await (
      await app.request(`/thoughts/${thoughtId}/charters/${charterId}`, { headers: headers() })
    ).json()) as { questionCount: number };
    expect(view.questionCount).toBe(0);
  });

  it("refuses turns on an abandoned charter", async () => {
    const { app } = appAndDb();
    const thoughtId = await newThought(app);
    const charterId = await newCharter(app, thoughtId);
    await app.request(`/thoughts/${thoughtId}/charters/${charterId}/abandon`, {
      method: "POST",
      headers: headers(),
    });
    const res = await turn(app, thoughtId, charterId, { text: "too late" });
    expect(res.status).toBe(409);
  });
});

describe("proposing, accepting and abandoning", () => {
  const propose = (app: App, thoughtId: string, charterId: string, body: unknown) =>
    app.request(`/thoughts/${thoughtId}/charters/${charterId}/propose`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    });

  it("refuses a draft above observe", async () => {
    const { db, app } = appAndDb();
    const thoughtId = await newThought(app);
    const charterId = await newCharter(app, thoughtId);

    for (const autonomy of ["draft", "send"]) {
      const res = await propose(app, thoughtId, charterId, {
        draft: { ...draft, autonomy },
      });
      expect(res.status).toBe(422);
      expect(((await res.json()) as { field: string }).field).toBe("autonomy");
    }
    expect(
      db
        .select()
        .from(schema.events)
        .all()
        .filter((e) => e.kind === "direction.proposal"),
    ).toHaveLength(0);
  });

  it("stores the draft and one charter-sourced proposal at observe", async () => {
    const { db, app } = appAndDb();
    const thoughtId = await newThought(app);
    const charterId = await newCharter(app, thoughtId);

    const res = await propose(app, thoughtId, charterId, { draft });
    expect(res.status).toBe(200);

    const view = (await (
      await app.request(`/thoughts/${thoughtId}/charters/${charterId}`, { headers: headers() })
    ).json()) as { status: string; draft: { name: string } };
    expect(view.status).toBe("proposed");
    expect(view.draft.name).toBe("Release notes");

    const proposals = db
      .select()
      .from(schema.events)
      .all()
      .filter((e) => e.kind === "direction.proposal")
      .map((e) => JSON.parse(e.payload) as Record<string, unknown>);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]?.["source"]).toBe("charter");
    expect(proposals[0]?.["charterId"]).toBe(charterId);
    expect(proposals[0]?.["evidence"]).toEqual({
      total: 0,
      discarded: 0,
      sent: 0,
      overrideRate: 0,
    });

    const listed = (await (
      await app.request("/proposals?status=pending", { headers: headers() })
    ).json()) as { source: string; proposal: { field: string } }[];
    expect(listed).toHaveLength(1);
    expect(listed[0]?.source).toBe("charter");
    expect(listed[0]?.proposal.field).toBe("direction");
  });

  it("supersedes the earlier proposal when the charter is proposed again", async () => {
    const { db, app } = appAndDb();
    const thoughtId = await newThought(app);
    const charterId = await newCharter(app, thoughtId);

    await propose(app, thoughtId, charterId, { draft });
    const second = await propose(app, thoughtId, charterId, {
      draft: { ...draft, name: "Release notes v2" },
    });
    expect(((await second.json()) as { superseded: number }).superseded).toBe(1);

    const resolved = db
      .select()
      .from(schema.events)
      .all()
      .filter((e) => e.kind === "direction.proposal.resolved")
      .map((e) => JSON.parse(e.payload) as { resolution: string });
    expect(resolved).toEqual([{ proposalEventId: expect.any(String), resolution: "superseded" }]);

    const pending = (await (
      await app.request("/proposals?status=pending", { headers: headers() })
    ).json()) as unknown[];
    expect(pending).toHaveLength(1);
  });

  it("goes back to collecting and supersedes when the operator adds a turn", async () => {
    const { app } = appAndDb();
    const thoughtId = await newThought(app);
    const charterId = await newCharter(app, thoughtId);
    await propose(app, thoughtId, charterId, { draft });

    const res = await app.request(`/thoughts/${thoughtId}/charters/${charterId}/turns`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ text: "also mention the date", author: "operator", kind: "note" }),
    });
    expect(((await res.json()) as { superseded: number }).superseded).toBe(1);

    const view = (await (
      await app.request(`/thoughts/${thoughtId}/charters/${charterId}`, { headers: headers() })
    ).json()) as { status: string };
    expect(view.status).toBe("collecting");
  });

  it("accepts once, and refuses further edits afterwards", async () => {
    const { app } = appAndDb();
    const thoughtId = await newThought(app);
    const charterId = await newCharter(app, thoughtId);

    const tooEarly = await app.request(`/thoughts/${thoughtId}/charters/${charterId}/accept`, {
      method: "POST",
      headers: headers(),
    });
    expect(tooEarly.status).toBe(409);

    await propose(app, thoughtId, charterId, { draft });
    const accepted = await app.request(`/thoughts/${thoughtId}/charters/${charterId}/accept`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ directionId: "work/release-notes" }),
    });
    expect(accepted.status).toBe(200);
    expect(((await accepted.json()) as { draft: { name: string } }).draft.name).toBe(
      "Release notes",
    );

    // Accepting closes the proposal too: it must not stay pending in /proposals.
    const pendingAfterAccept = (await (
      await app.request("/proposals?status=pending", { headers: headers() })
    ).json()) as unknown[];
    expect(pendingAfterAccept).toHaveLength(0);

    const again = await app.request(`/thoughts/${thoughtId}/charters/${charterId}/accept`, {
      method: "POST",
      headers: headers(),
    });
    expect(again.status).toBe(409);

    const abandon = await app.request(`/thoughts/${thoughtId}/charters/${charterId}/abandon`, {
      method: "POST",
      headers: headers(),
    });
    expect(abandon.status).toBe(409);
  });

  it("keeps the draft after an abandon", async () => {
    const { app } = appAndDb();
    const thoughtId = await newThought(app);
    const charterId = await newCharter(app, thoughtId);
    await propose(app, thoughtId, charterId, { draft });

    await app.request(`/thoughts/${thoughtId}/charters/${charterId}/abandon`, {
      method: "POST",
      headers: headers(),
    });
    const view = (await (
      await app.request(`/thoughts/${thoughtId}/charters/${charterId}`, { headers: headers() })
    ).json()) as { status: string; draft: { name: string } | null };
    expect(view.status).toBe("abandoned");
    expect(view.draft?.name).toBe("Release notes");

    const pending = (await (
      await app.request("/proposals?status=pending", { headers: headers() })
    ).json()) as unknown[];
    expect(pending).toHaveLength(0);
  });
});

describe("POST /directions/preview with a draft", () => {
  function addSignal(db: ReturnType<typeof appAndDb>["db"], body: string) {
    db.insert(schema.signals)
      .values({
        id: `s-${body.length}-${Math.random().toString(36).slice(2, 8)}`,
        adapter: "test",
        externalId: body,
        sender: "colleague@example.test",
        recipients: "[]",
        kind: "message",
        body,
        receivedAt: new Date().toISOString(),
        disposition: "escalated",
        directionId: null,
        dedupeKey: body,
      })
      .run();
  }

  const preview = (app: App, body: unknown) =>
    app.request("/directions/preview", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    });

  it("matches a draft in memory and writes no direction", async () => {
    const { db, app } = appAndDb();
    addSignal(db, "release notes for friday need a read");
    addSignal(db, "lunch?");

    const res = await preview(app, { draft });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      source: string;
      directionId: null;
      name: string;
      wouldMatch: number;
      sampled: number;
      samples: { wouldMatch: boolean }[];
    };
    expect(body.source).toBe("charter");
    expect(body.directionId).toBeNull();
    expect(body.name).toBe("Release notes");
    expect(body.sampled).toBe(2);
    expect(body.wouldMatch).toBe(1);
    expect(body.samples.filter((s) => s.wouldMatch)).toHaveLength(1);

    expect(db.select().from(schema.directions).all()).toHaveLength(0);

    const events = db
      .select()
      .from(schema.events)
      .all()
      .filter((e) => e.kind === "direction.previewed");
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toContain('"source":"charter"');
    // The draft text stays out of the audit log.
    expect(events[0]?.payload).not.toContain("Answer release-note questions");
  });

  it("rejects both or neither of directionId and draft", async () => {
    const { app } = appAndDb();
    expect((await preview(app, {})).status).toBe(400);
    expect((await preview(app, { directionId: "work/boss", draft })).status).toBe(400);
  });
});
