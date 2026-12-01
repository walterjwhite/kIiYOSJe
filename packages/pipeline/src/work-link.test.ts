import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NewSignal } from "@mind/core";
import * as schema from "@mind/core";
import {
  type AutolinkSettings,
  directions,
  events,
  signals,
  thoughts,
  writeAutolinkSettings,
} from "@mind/core";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import { AdapterRegistry } from "./adapter-registry.js";
import type { ClassifierOutput } from "./classify.js";
import { ingest } from "./ingest.js";
import {
  confirmLinkSuggestion,
  dismissLinkSuggestions,
  linkWorkSignal,
  pendingLinkSuggestions,
} from "./work-link.js";

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

function setup(withDirection = false) {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  if (withDirection) {
    db.insert(directions)
      .values({
        id: "work/ci",
        name: "ci",
        scopeKind: "person",
        scopeValue: "ci@example.com",
        posture: "surface",
        standard: "x",
        autonomy: "observe",
        confidenceMin: 0.5,
        enabled: true,
        version: 1,
      })
      .run();
  }
  return db;
}
type Db = ReturnType<typeof setup>;

let n = 0;
function addSignal(
  db: Db,
  over: {
    id?: string;
    adapter?: string;
    threadId?: string | null;
    dedupeKey?: string;
    subject?: string | null;
    body?: string;
    thoughtId?: string | null;
  } = {},
) {
  const id = over.id ?? `s${++n}`;
  db.insert(signals)
    .values({
      id,
      adapter: over.adapter ?? "gmail",
      externalId: id,
      threadId: over.threadId ?? null,
      sender: "ci@example.com",
      recipients: "[]",
      kind: "email",
      subject: over.subject ?? null,
      body: over.body ?? "x",
      receivedAt: new Date().toISOString(),
      disposition: "promoted",
      dedupeKey: over.dedupeKey ?? id,
      thoughtId: over.thoughtId ?? null,
    })
    .run();
  return id;
}

function addGoal(db: Db, id: string, over: { title?: string; body?: string; state?: string } = {}) {
  db.insert(thoughts)
    .values({
      id,
      title: over.title ?? `Goal ${id}`,
      body: over.body ?? "",
      state: over.state ?? "goal",
    })
    .run();
  return id;
}

/** A stored signal whose githubKey is the given `pr:`/`issue:` key, linked to `goalId`. */
function addKeyOwner(db: Db, goalId: string, key = "pr:acme/widgets#42") {
  const [kind, rest] = key.split(":");
  const [repo, num] = rest!.split("#");
  const [owner, name] = repo!.split("/");
  addSignal(db, {
    adapter: kind === "pr" ? "github" : "gmail",
    threadId: kind === "pr" ? `${repo}#${num}` : null,
    dedupeKey:
      kind === "issue"
        ? `message-id:${owner}/${name}/issues/${num}/${goalId}@github.com`
        : `message-id:${owner}/${name}/pull/${num}/${goalId}@github.com`,
    thoughtId: goalId,
  });
}

/** The signal row linkWorkSignal/confirm update — content doesn't matter, the
 * LinkableSignal argument carries what extraction sees. */
function storeCi(db: Db, over: { thoughtId?: string | null } = {}) {
  return addSignal(db, {
    id: "ci-1",
    subject: CI_SIGNAL.subject,
    body: CI_SIGNAL.body,
    thoughtId: over.thoughtId ?? null,
  });
}

const CI_SIGNAL = {
  id: "ci-1",
  adapter: "gmail",
  threadId: null,
  dedupeKey: "ci-1",
  subject: "[acme/widgets] Build failed: Deploy",
  body: "Workflow run failed. See https://github.com/acme/widgets/pull/42 — branch fix/deploy on https://github.com/acme/widgets/actions/runs/9",
  thoughtId: null,
};

const AUTOLINK: AutolinkSettings = { enabled: true, threshold: 0.8 };
const NO_AUTOLINK: AutolinkSettings = { enabled: false, threshold: 0.8 };

const eventsOf = (db: Db, kind: string) =>
  db
    .select()
    .from(events)
    .all()
    .filter((e) => e.kind === kind);
const thoughtOf = (db: Db, id: string) =>
  db
    .select()
    .from(signals)
    .all()
    .find((s) => s.id === id)?.thoughtId;

describe("linkWorkSignal", () => {
  it("auto-links a CI failure to the Goal owning the same pr: key", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1", { title: "Ship widgets deploy" });
    addKeyOwner(db, "g1");

    const result = linkWorkSignal(db, CI_SIGNAL, AUTOLINK);

    expect(result).toMatchObject({ kind: "linked", thoughtId: "g1", key: "pr:acme/widgets#42" });
    expect(thoughtOf(db, "ci-1")).toBe("g1");
    const ev = eventsOf(db, "signal.thought_linked").at(-1)!;
    expect(ev.actor).toBe("system");
    const payload = JSON.parse(ev.payload);
    expect(payload).toMatchObject({
      signalId: "ci-1",
      thoughtId: "g1",
      auto: true,
      via: "work-context",
      key: "pr:acme/widgets#42",
    });
    expect(payload.workContext.repo).toBe("acme/widgets");
  });

  it("links a second signal on the same key too", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1");
    addKeyOwner(db, "g1");
    linkWorkSignal(db, CI_SIGNAL, AUTOLINK);

    const second = { ...CI_SIGNAL, id: "ci-2", dedupeKey: "ci-2" };
    addSignal(db, { id: "ci-2" });
    expect(linkWorkSignal(db, second, AUTOLINK)).toMatchObject({ kind: "linked" });
  });

  it("suggests, never links, on a repo-only match", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1", { title: "Fix acme/widgets deploy pipeline" });

    const result = linkWorkSignal(
      db,
      { ...CI_SIGNAL, body: "build failed for acme/widgets, no PR link" },
      AUTOLINK,
    );

    expect(result.kind).toBe("suggested");
    expect(eventsOf(db, "signal.thought_linked")).toHaveLength(0);
    const sug = eventsOf(db, "signal.link_suggested");
    expect(sug).toHaveLength(1);
    expect(JSON.parse(sug[0]!.payload)).toMatchObject({
      signalId: "ci-1",
      thoughtId: "g1",
      reason: "repo",
    });
    expect(thoughtOf(db, "ci-1")).toBeNull();
  });

  it("suggests on a branch-only match", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1", { title: "Investigate hotfix-1 rollback" });

    const result = linkWorkSignal(
      db,
      {
        ...CI_SIGNAL,
        body: "workflow failed for acme/widgets on branch hotfix-1 — https://github.com/acme/widgets/actions/runs/9",
      },
      AUTOLINK,
    );

    expect(result.kind).toBe("suggested");
    expect(JSON.parse(eventsOf(db, "signal.link_suggested")[0]!.payload)).toMatchObject({
      thoughtId: "g1",
      reason: "branch",
    });
  });

  it("suggests both Goals when two own the same key — never auto-links", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1");
    addGoal(db, "g2");
    addKeyOwner(db, "g1");
    addKeyOwner(db, "g2");

    const result = linkWorkSignal(db, CI_SIGNAL, AUTOLINK);

    expect(result.kind).toBe("suggested");
    expect([...(result.candidates ?? [])].sort()).toEqual(["g1", "g2"]);
    expect(eventsOf(db, "signal.thought_linked")).toHaveLength(0);
    expect(eventsOf(db, "signal.link_suggested")).toHaveLength(2);
  });

  it("ignores closed and parked Goals that own the key", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1", { state: "closed" });
    addGoal(db, "g2", { state: "parked" });
    addKeyOwner(db, "g1", "issue:acme/widgets#43");
    addKeyOwner(db, "g2", "issue:acme/widgets#44");

    const result = linkWorkSignal(
      db,
      { ...CI_SIGNAL, body: "see https://github.com/acme/widgets/issues/43 still open" },
      AUTOLINK,
    );
    expect(result.kind).not.toBe("linked");
    expect(eventsOf(db, "signal.thought_linked")).toHaveLength(0);
  });

  it("autolink.enabled=false suppresses the auto-link but not the suggestion", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1");
    addKeyOwner(db, "g1");

    const result = linkWorkSignal(db, CI_SIGNAL, NO_AUTOLINK);

    expect(result.kind).toBe("suggested");
    expect(eventsOf(db, "signal.thought_linked")).toHaveLength(0);
    expect(JSON.parse(eventsOf(db, "signal.link_suggested")[0]!.payload)).toMatchObject({
      thoughtId: "g1",
      reason: "key",
      key: "pr:acme/widgets#42",
    });
  });

  it("never re-links a signal already linked to a Goal, but may suggest another", () => {
    const db = setup();
    addGoal(db, "g1");
    addGoal(db, "g2");
    addKeyOwner(db, "g1");
    storeCi(db, { thoughtId: "g2" });

    const result = linkWorkSignal(db, { ...CI_SIGNAL, thoughtId: "g2" }, AUTOLINK);

    expect(result.kind).toBe("suggested");
    expect(result.candidates).toEqual(["g1"]);
    expect(eventsOf(db, "signal.thought_linked")).toHaveLength(0);
    expect(thoughtOf(db, "ci-1")).toBe("g2");
  });

  it("does not suggest the Goal the signal is already linked to", () => {
    const db = setup();
    addGoal(db, "g1");
    addKeyOwner(db, "g1");
    storeCi(db, { thoughtId: "g1" });

    const result = linkWorkSignal(db, { ...CI_SIGNAL, thoughtId: "g1" }, AUTOLINK);

    expect(result.kind).toBe("none");
    expect(eventsOf(db, "signal.link_suggested")).toHaveLength(0);
  });

  it("returns no-context for unparseable bodies", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1");
    const result = linkWorkSignal(
      db,
      { ...CI_SIGNAL, subject: "hello", body: "no repo here at all" },
      AUTOLINK,
    );
    expect(result).toEqual({ kind: "skipped", reason: "no-context" });
  });
});

describe("link suggestions", () => {
  it("lists a pending suggestion with the Goal's title and state", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1", { title: "Fix acme/widgets deploys" });
    linkWorkSignal(
      db,
      { ...CI_SIGNAL, body: "build failed for acme/widgets, no PR link" },
      AUTOLINK,
    );

    const pending = pendingLinkSuggestions(db, "ci-1");
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      thoughtId: "g1",
      title: "Fix acme/widgets deploys",
      state: "goal",
    });
  });

  it("confirm writes signal.thought_linked with actor user and clears the suggestion", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1", { title: "Fix acme/widgets deploys" });
    linkWorkSignal(
      db,
      { ...CI_SIGNAL, body: "build failed for acme/widgets, no PR link" },
      AUTOLINK,
    );

    const result = confirmLinkSuggestion(db, "ci-1", "g1");
    expect(result).toEqual({ ok: true, thoughtId: "g1" });
    expect(thoughtOf(db, "ci-1")).toBe("g1");

    const ev = eventsOf(db, "signal.thought_linked").at(-1)!;
    expect(ev.actor).toBe("user");
    expect(JSON.parse(ev.payload)).toMatchObject({ signalId: "ci-1", thoughtId: "g1" });
    expect(pendingLinkSuggestions(db, "ci-1")).toHaveLength(0);
  });

  it("confirm re-validates Goal state: a closed Goal cannot be linked", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1", { title: "Fix acme/widgets deploys" });
    linkWorkSignal(
      db,
      { ...CI_SIGNAL, body: "build failed for acme/widgets, no PR link" },
      AUTOLINK,
    );
    db.update(thoughts).set({ state: "closed" }).where(eq(thoughts.id, "g1")).run();

    const result = confirmLinkSuggestion(db, "ci-1", "g1");
    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(thoughtOf(db, "ci-1")).toBeNull();
  });

  it("confirm refuses when there is no pending suggestion for that Goal", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1");
    addGoal(db, "g2");
    const result = confirmLinkSuggestion(db, "ci-1", "g2");
    expect(result).toMatchObject({ ok: false, status: 404 });
  });

  it("dismiss clears pending suggestions and records the event", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1", { title: "Fix acme/widgets deploys" });
    linkWorkSignal(
      db,
      { ...CI_SIGNAL, body: "build failed for acme/widgets, no PR link" },
      AUTOLINK,
    );

    dismissLinkSuggestions(db, "ci-1");
    expect(pendingLinkSuggestions(db, "ci-1")).toHaveLength(0);
    expect(eventsOf(db, "signal.link_dismissed")).toHaveLength(1);
  });

  it("dismiss one candidate keeps the others pending", () => {
    const db = setup();
    storeCi(db);
    addGoal(db, "g1");
    addGoal(db, "g2");
    addKeyOwner(db, "g1");
    addKeyOwner(db, "g2");
    linkWorkSignal(db, CI_SIGNAL, AUTOLINK);
    expect(pendingLinkSuggestions(db, "ci-1")).toHaveLength(2);

    dismissLinkSuggestions(db, "ci-1", "g1");
    const pending = pendingLinkSuggestions(db, "ci-1");
    expect(pending.map((p) => p.thoughtId)).toEqual(["g2"]);
  });
});

describe("ingest work-context linking", () => {
  const classifier: ClassifierOutput = {
    confidence: 0.95,
    intent: "ci failure",
    signalKind: "information",
    urgency: "high",
    commitment: null,
    commitmentDueDate: null,
    escalateBy: null,
    sensitiveTopics: [],
    answerable: false,
    answerBlocker: "needs a human",
  };

  const ciSignal: NewSignal = {
    adapter: "gmail",
    externalId: "ci-mail-1",
    threadId: null,
    sender: "ci@example.com",
    recipients: ["me@example.com"],
    kind: "email",
    subject: "[acme/widgets] Build failed: Deploy",
    body: "Workflow run failed. See https://github.com/acme/widgets/pull/42 for details.",
    receivedAt: new Date("2026-11-20T10:00:00.000Z"),
    urgencyHint: null,
  };

  beforeEach(() => {
    process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-worklink-"));
    process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-worklink-data-"));
  });

  it("links a stored CI-failure signal to the Goal owning the same pr: key", async () => {
    const db = setup(true);
    addGoal(db, "g1", { title: "Ship widgets deploy" });
    addKeyOwner(db, "g1");

    const result = await ingest(db, ciSignal, new AdapterRegistry(), {
      classifierOutput: classifier,
    });

    const row = db
      .select()
      .from(signals)
      .all()
      .find((s) => s.id === result.signalId)!;
    expect(row.thoughtId).toBe("g1");
    const ev = eventsOf(db, "signal.thought_linked").at(-1)!;
    expect(JSON.parse(ev.payload)).toMatchObject({
      signalId: result.signalId,
      thoughtId: "g1",
      auto: true,
      via: "work-context",
    });
  });

  it("honours autolink.enabled=false at ingest: suggestion, not link", async () => {
    writeAutolinkSettings({ enabled: false, threshold: 0.8 });
    const db = setup(true);
    addGoal(db, "g1");
    addKeyOwner(db, "g1");

    const result = await ingest(db, ciSignal, new AdapterRegistry(), {
      classifierOutput: classifier,
    });

    const row = db
      .select()
      .from(signals)
      .all()
      .find((s) => s.id === result.signalId)!;
    expect(row.thoughtId).not.toBe("g1");
    expect(eventsOf(db, "signal.thought_linked")).toHaveLength(0);
    expect(eventsOf(db, "signal.link_suggested").length).toBeGreaterThan(0);
  });
});
