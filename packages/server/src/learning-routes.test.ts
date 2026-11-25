import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-lr-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-lr-data-"));
process.env["MIND_AI_PROVIDER"] = "openai";
delete process.env["OPENAI_API_KEY"];
delete process.env["MIND_AI_API_KEY"];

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

function appWithDb() {
  return appAndDb().app;
}

const headers = () => ({ Authorization: `Bearer ${auth.getToken()}` });

describe("/admin/learning (nightly window)", () => {
  it("defaults to 00:00 to 04:00, and saves a new window", async () => {
    const app = appWithDb();
    const first = await app.request("/admin/learning", { headers: headers() });
    expect(await first.json()).toEqual({
      windowStart: "00:00",
      windowEnd: "04:00",
      idleEnabled: true,
      idleMinutes: 10,
      minNewDecisions: 5,
      minGapMinutes: 60,
      reproposeAfterDays: 30,
    });

    const put = await app.request("/admin/learning", {
      method: "PUT",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ windowStart: "01:00", windowEnd: "05:30" }),
    });
    expect(put.status).toBe(200);
    const again = await app.request("/admin/learning", { headers: headers() });
    expect(await again.json()).toMatchObject({ windowStart: "01:00", windowEnd: "05:30" });
  });

  it("saves the idle trigger settings and rejects out-of-range values", async () => {
    const app = appWithDb();
    const put = (body: unknown) =>
      app.request("/admin/learning", {
        method: "PUT",
        headers: { ...headers(), "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const window = { windowStart: "00:00", windowEnd: "04:00" };
    expect(
      (
        await put({
          ...window,
          idleEnabled: false,
          idleMinutes: 20,
          minNewDecisions: 8,
          minGapMinutes: 120,
        })
      ).status,
    ).toBe(200);
    const saved = await app.request("/admin/learning", { headers: headers() });
    expect(await saved.json()).toMatchObject({
      idleEnabled: false,
      idleMinutes: 20,
      minNewDecisions: 8,
      minGapMinutes: 120,
    });
    expect((await put({ ...window, idleMinutes: 0 })).status).toBe(400);
  });

  it("rejects a malformed time", async () => {
    const res = await appWithDb().request("/admin/learning", {
      method: "PUT",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ windowStart: "25:00", windowEnd: "04:00" }),
    });
    expect(res.status).toBe(400);
  });
});

describe("/proposals/schedule", () => {
  it("reports the window and, after a manual run, the last run", async () => {
    const app = appWithDb();
    const before = (await (
      await app.request("/proposals/schedule", { headers: headers() })
    ).json()) as { lastRun: unknown; running: boolean };
    expect(before.lastRun).toBeNull();
    expect(before.running).toBe(false);

    const run = await app.request("/proposals/run", { method: "POST", headers: headers() });
    expect(run.status).toBe(200);
    const after = (await (
      await app.request("/proposals/schedule", { headers: headers() })
    ).json()) as {
      lastRun: { trigger: string; durationMs?: number } | null;
      lastScheduledRun: unknown;
      running: boolean;
    };
    expect(after.lastRun?.trigger).toBe("manual");
    expect(after.lastRun?.durationMs).toBeGreaterThanOrEqual(0);
    expect(after.running).toBe(false);
    expect(after.lastScheduledRun).toBeNull();
  });
});

describe("/proposals/run while running", () => {
  it("reports running and refuses a second run", async () => {
    const app = appWithDb();
    const first = app.request("/proposals/run", { method: "POST", headers: headers() });
    const second = app.request("/proposals/run", { method: "POST", headers: headers() });
    const statusRes = app.request("/proposals/schedule", { headers: headers() });
    const status = (await (await statusRes).json()) as { running: boolean };
    expect(status.running).toBe(true);
    expect((await second).status).toBe(409);
    expect((await first).status).toBe(200);
  });
});

describe("accepting a proposal for a new Direction", () => {
  it("lists the hand edit on the accepted proposal", async () => {
    const { db, app } = appAndDb();
    db.insert(schema.events)
      .values({
        id: "p1",
        actor: "system",
        kind: "direction.proposal",
        payload: JSON.stringify({
          kind: "new",
          directionId: null,
          field: "scope",
          currentValue: null,
          proposedValue: "alex@example.test",
          rationale: "synthetic",
          evidence: { total: 4, discarded: 0, sent: 0, overrideRate: 0 },
        }),
      })
      .run();
    const accept = await app.request("/proposals/p1/accept", {
      method: "POST",
      headers: headers(),
    });
    expect(accept.status).toBe(200);
    const list = (await (await app.request("/proposals", { headers: headers() })).json()) as {
      status: string;
      yamlChange: string | null;
    }[];
    expect(list[0]?.status).toBe("accepted");
    expect(list[0]?.yamlChange).toContain("alex@example.test");
  });
});

describe("accepting a drafted learning", () => {
  const learningProposal = (fileName: string) =>
    JSON.stringify({
      kind: "learning",
      source: "loop",
      directionId: "work/vendors",
      field: "learning",
      currentValue: null,
      proposedValue: {
        fileName,
        title: "Keep replies short",
        applies: "draft",
        content: "---\ntitle: Keep replies short\napplies: draft\n---\nReply in one sentence.\n",
      },
      rationale: "synthetic",
      evidence: { total: 3, discarded: 0, sent: 0, overrideRate: 1 },
      draftedBy: "model",
    });

  it("returns the note as file text with its path, and writes no file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mind-learnings-out-"));
    const previous = process.env["MIND_LEARNINGS_DIR"];
    process.env["MIND_LEARNINGS_DIR"] = dir;
    try {
      const { db, app } = appAndDb();
      db.insert(schema.events)
        .values({
          id: "p3",
          actor: "system",
          kind: "direction.proposal",
          payload: learningProposal("work-vendors-keep-replies-short.md"),
        })
        .run();
      const accept = await app.request("/proposals/p3/accept", {
        method: "POST",
        headers: headers(),
      });
      expect(accept.status).toBe(200);
      const body = (await accept.json()) as {
        yamlChange: string;
        learningFile: { fileName: string; path: string; content: string };
      };
      expect(body.yamlChange).toContain("learnings/");
      expect(body.learningFile.path).toBe(join(dir, "work-vendors-keep-replies-short.md"));
      expect(body.learningFile.content).toContain("Reply in one sentence.");
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env["MIND_LEARNINGS_DIR"];
      else process.env["MIND_LEARNINGS_DIR"] = previous;
    }
  });

  it("will not hand back a path outside the learnings folder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mind-learnings-out-"));
    const previous = process.env["MIND_LEARNINGS_DIR"];
    process.env["MIND_LEARNINGS_DIR"] = dir;
    try {
      const { db, app } = appAndDb();
      db.insert(schema.events)
        .values({
          id: "p4",
          actor: "system",
          kind: "direction.proposal",
          payload: learningProposal("../../.bashrc"),
        })
        .run();
      const accept = await app.request("/proposals/p4/accept", {
        method: "POST",
        headers: headers(),
      });
      const body = (await accept.json()) as { learningFile: { path: string } };
      expect(body.learningFile.path).toBe(join(dir, "bashrc.md"));
    } finally {
      if (previous === undefined) delete process.env["MIND_LEARNINGS_DIR"];
      else process.env["MIND_LEARNINGS_DIR"] = previous;
    }
  });
});

describe("accepting a drafted Direction", () => {
  it("returns the Direction as file text to review, and writes no Direction", async () => {
    const { db, app } = appAndDb();
    db.insert(schema.events)
      .values({
        id: "p2",
        actor: "system",
        kind: "direction.proposal",
        payload: JSON.stringify({
          kind: "new",
          source: "loop",
          directionId: null,
          field: "direction",
          currentValue: null,
          proposedValue: {
            name: "Messages from alex@example.test",
            scope: { kind: "person", value: "alex@example.test" },
            posture: "draft",
            autonomy: "observe",
            standard: "Confirm the date in one line.\nKeep it friendly.",
          },
          rationale: "synthetic",
          evidence: { total: 4, discarded: 0, sent: 0, overrideRate: 0 },
          draftedBy: "rules",
        }),
      })
      .run();
    const accept = await app.request("/proposals/p2/accept", {
      method: "POST",
      headers: headers(),
    });
    expect(accept.status).toBe(200);
    const body = (await accept.json()) as { yamlChange: string; directionYaml: string };
    expect(body.yamlChange).toContain("new file under directions/");
    expect(body.directionYaml).toContain("autonomy: observe");
    expect(body.directionYaml).toContain("value: alex@example.test");
    expect(body.directionYaml).toContain("standard: |");
    expect(db.select().from(schema.directions).all()).toHaveLength(0);
  });
});

describe("/learnings", () => {
  it("requires the token", async () => {
    expect((await appWithDb().request("/learnings")).status).toBe(401);
  });

  it("lists learnings and the files that were skipped", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mind-lr-learnings-"));
    process.env["MIND_LEARNINGS_DIR"] = dir;
    try {
      writeFileSync(join(dir, "tone.md"), "---\ntitle: Tone\n---\nKeep it short.");
      writeFileSync(join(dir, "broken.md"), "---\napplies: nope\n---\nx");
      const res = await appWithDb().request("/learnings", { headers: headers() });
      const body = (await res.json()) as {
        learnings: { id: string; title: string }[];
        problems: { id: string }[];
      };
      expect(body.learnings.map((l) => l.title)).toEqual(["Tone"]);
      const tone = body.learnings[0] as { updatedAt?: string };
      expect(Number.isNaN(Date.parse(tone.updatedAt ?? ""))).toBe(false);
      expect(body.problems.map((p) => p.id)).toEqual(["broken"]);
    } finally {
      delete process.env["MIND_LEARNINGS_DIR"];
    }
  });
});

describe("GET /proposals/:id", () => {
  const proposal = {
    kind: "narrow",
    directionId: "work/boss",
    field: "confidenceMin",
    currentValue: 0.7,
    proposedValue: 0.75,
    rationale: "synthetic",
    evidence: { total: 10, discarded: 3, sent: 2, overrideRate: 0.3 },
  };
  function seed(db: ReturnType<typeof appAndDb>["db"]) {
    db.insert(schema.directions)
      .values({
        id: "work/boss",
        name: "boss",
        scopeKind: "person",
        scopeValue: "boss@example.test",
        posture: "absorb",
        standard: "Reply promptly.",
        autonomy: "draft",
        confidenceMin: 0.7,
        enabled: true,
        version: 1,
      })
      .run();
    db.insert(schema.events)
      .values([
        {
          id: "insight-1",
          actor: "system",
          kind: "learning.insight",
          at: "2026-11-20T02:00:00.400Z",
          payload: JSON.stringify({
            at: "2026-11-20T02:00:00.000Z",
            insight: "You discard most drafts to this sender.",
            proposalCount: 1,
          }),
        },
        {
          id: "p-run",
          actor: "system",
          kind: "direction.proposal",
          at: "2026-11-20T02:00:00.100Z",
          payload: JSON.stringify(proposal),
        },
        {
          id: "run-1",
          actor: "system",
          kind: "learning.run",
          at: "2026-11-20T02:00:00.500Z",
          payload: JSON.stringify({
            at: "2026-11-20T02:00:00.000Z",
            trigger: "manual",
            proposalCount: 1,
            insight: true,
            durationMs: 480,
          }),
        },
        {
          id: "p-orphan",
          actor: "system",
          kind: "direction.proposal",
          at: "2026-11-21T09:00:00.000Z",
          payload: JSON.stringify(proposal),
        },
      ])
      .run();
  }

  it("returns the suggestion, when it was made, its run with the AI explanation, and the Direction now", async () => {
    const { db, app } = appAndDb();
    seed(db);
    const res = await app.request("/proposals/p-run", { headers: headers() });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      eventId: "p-run",
      at: "2026-11-20T02:00:00.100Z",
      status: "pending",
      resolvedAt: null,
      run: {
        at: "2026-11-20T02:00:00.000Z",
        trigger: "manual",
        durationMs: 480,
        insight: "You discard most drafts to this sender.",
      },
      direction: {
        id: "work/boss",
        name: "boss",
        autonomy: "draft",
        confidenceMin: 0.7,
        enabled: true,
      },
    });
  });

  it("has no run for a suggestion made outside any recorded run", async () => {
    const { db, app } = appAndDb();
    seed(db);
    const body = (await (
      await app.request("/proposals/p-orphan", { headers: headers() })
    ).json()) as {
      run: unknown;
    };
    expect(body.run).toBeNull();
  });

  it("gives the answer time once a suggestion is answered, on the item and in the list", async () => {
    const { db, app } = appAndDb();
    seed(db);
    await app.request("/proposals/p-run/reject", { method: "POST", headers: headers() });
    const one = (await (await app.request("/proposals/p-run", { headers: headers() })).json()) as {
      status: string;
      resolvedAt: string | null;
    };
    expect(one.status).toBe("rejected");
    expect(Number.isNaN(Date.parse(one.resolvedAt ?? ""))).toBe(false);
    const list = (await (
      await app.request("/proposals?days=3650", { headers: headers() })
    ).json()) as {
      eventId: string;
      resolvedAt: string | null;
    }[];
    expect(list.find((p) => p.eventId === "p-run")?.resolvedAt).toBe(one.resolvedAt);
    expect(list.find((p) => p.eventId === "p-orphan")?.resolvedAt).toBeNull();
  });

  it("404s for an unknown suggestion", async () => {
    const { app } = appAndDb();
    expect((await app.request("/proposals/nope", { headers: headers() })).status).toBe(404);
  });
});
