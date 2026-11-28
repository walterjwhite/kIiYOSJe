import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Adapter, NewSignal, ResolveRule } from "@mind/core";
import * as schema from "@mind/core";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AdapterRegistry } from "./adapter-registry.js";
import { loadResolveRules } from "./directions-loader.js";
import { pause, resume } from "@mind/core";
import { approveTrash, moveSignalToTrash, restoreTrash, runResolution } from "./pr-resolution.js";

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);
const KEYS = ["MIND_CONFIG_DIR", "MIND_DATA_DIR", "MIND_MAILBOX_WRITE_ENABLED"];
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
  process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-prr-"));
  process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-prr-data-"));
  process.env["MIND_MAILBOX_WRITE_ENABLED"] = "true";
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

type State = "open" | "closed" | "merged" | "unknown";

class FakeGitHub implements Adapter {
  readonly id = "github";
  readonly capabilities = { canSend: false, canStream: false };
  asked: string[][] = [];
  constructor(private readonly states: Record<string, State>) {}
  async start(_sink: (s: NewSignal) => void): Promise<void> {}
  async stop(): Promise<void> {}
  async githubStates(keys: readonly string[]): Promise<Map<string, State>> {
    this.asked.push([...keys]);
    return new Map(keys.map((k) => [k, this.states[k] ?? "unknown"]));
  }
}

class FakeGmail implements Adapter {
  readonly id = "gmail";
  readonly capabilities = { canSend: true, canStream: false, canTrash: true };
  trashed: string[] = [];
  restored: string[] = [];
  fail = false;
  async start(_sink: (s: NewSignal) => void): Promise<void> {}
  async stop(): Promise<void> {}
  async trash(externalId: string): Promise<void> {
    if (this.fail) throw Object.assign(new Error("boom"), { statusCode: 503 });
    this.trashed.push(externalId);
  }
  async untrash(externalId: string): Promise<void> {
    this.restored.push(externalId);
  }
}

function setup(autonomy: "observe" | "draft" | "send") {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  db.insert(schema.directions)
    .values({
      id: "work/github-notifications",
      name: "github-notifications",
      scopeKind: "person",
      scopeValue: "notifications@github.test",
      posture: "surface",
      standard: "s",
      autonomy,
      confidenceMin: 0.6,
      enabled: true,
      version: 1,
    })
    .run();
  return db;
}
type Db = ReturnType<typeof setup>;

function mail(
  db: Db,
  id: string,
  messageId: string,
  over: Partial<typeof schema.signals.$inferInsert> = {},
) {
  db.insert(schema.signals)
    .values({
      id,
      adapter: "gmail",
      externalId: `gm-${id}`,
      sender: "notifications@github.test",
      recipients: "[]",
      kind: "email",
      body: "b",
      receivedAt: new Date().toISOString(),
      disposition: "promoted",
      dedupeKey: `message-id:${messageId}`,
      directionId: "work/github-notifications",
      ...over,
    })
    .run();
}

const RULES = new Map<string, ResolveRule[]>([
  [
    "work/github-notifications",
    [
      { when: "pr_closed", do: "trash" },
      { when: "issue_closed", do: "acknowledge" },
    ],
  ],
]);

function registry(github: FakeGitHub, gmail: FakeGmail): AdapterRegistry {
  const r = new AdapterRegistry();
  r.register(github);
  r.register(gmail);
  return r;
}
const rows = (db: Db, signalId: string) =>
  db.select().from(schema.actions).where(eq(schema.actions.signalId, signalId)).all();
const resolvedEvents = (db: Db) =>
  db
    .select()
    .from(schema.events)
    .all()
    .filter((e) => e.kind === "signal.resolved")
    .map((e) => JSON.parse(e.payload) as Record<string, unknown>);
const reviewed = (db: Db, id: string) =>
  db.select().from(schema.signals).where(eq(schema.signals.id, id)).get()?.reviewedAt ?? null;

describe("runResolution", () => {
  it("at send: acknowledges and moves a merged PR's notification to Trash, once", async () => {
    const db = setup("send");
    mail(db, "s1", "octo/app/pull/1@github.com");
    mail(db, "s2", "octo/app/pull/2@github.com");
    const gh = new FakeGitHub({ "pr:octo/app#1": "merged", "pr:octo/app#2": "open" });
    const gm = new FakeGmail();
    await runResolution(db, registry(gh, gm), RULES);

    expect(gm.trashed).toEqual(["gm-s1"]);
    expect(reviewed(db, "s1")).not.toBeNull();
    expect(reviewed(db, "s2")).toBeNull();
    expect(rows(db, "s1").map((a) => [a.kind, a.status])).toEqual([["trash", "trashed"]]);
    expect(resolvedEvents(db)).toEqual([
      expect.objectContaining({
        signalId: "s1",
        key: "pr:octo/app#1",
        state: "merged",
        rule: "pr_closed",
        outcome: "trash",
      }),
    ]);

    // A second pass does not touch it again.
    await runResolution(db, registry(gh, gm), RULES);
    expect(gm.trashed).toEqual(["gm-s1"]);
  });

  it("at observe: records what it would do and changes nothing", async () => {
    const db = setup("observe");
    mail(db, "s1", "octo/app/pull/1@github.com");
    const gm = new FakeGmail();
    await runResolution(db, registry(new FakeGitHub({ "pr:octo/app#1": "closed" }), gm), RULES);
    expect(gm.trashed).toEqual([]);
    expect(reviewed(db, "s1")).toBeNull();
    expect(rows(db, "s1").map((a) => [a.kind, a.status])).toEqual([["trash", "observed"]]);
    expect(resolvedEvents(db)[0]).toMatchObject({ outcome: "observe", would: "trash" });
  });

  it("at draft: acknowledges and waits for approval, then trashes on approve and restores", async () => {
    const db = setup("draft");
    mail(db, "s1", "octo/app/pull/1@github.com");
    const gm = new FakeGmail();
    const reg = registry(new FakeGitHub({ "pr:octo/app#1": "merged" }), gm);
    await runResolution(db, reg, RULES);
    expect(gm.trashed).toEqual([]);
    expect(reviewed(db, "s1")).not.toBeNull();
    const pending = rows(db, "s1")[0];
    expect(pending?.status).toBe("trash_pending");

    expect(await approveTrash(db, reg, pending?.id ?? "")).toEqual({ ok: true, status: "trashed" });
    expect(gm.trashed).toEqual(["gm-s1"]);
    expect(await restoreTrash(db, reg, pending?.id ?? "")).toEqual({
      ok: true,
      status: "restored",
    });
    expect(gm.restored).toEqual(["gm-s1"]);
  });

  it("acknowledges a closed issue when its rule says acknowledge", async () => {
    const db = setup("send");
    mail(db, "s1", "octo/app/issues/9/c1@github.com");
    const gm = new FakeGmail();
    await runResolution(db, registry(new FakeGitHub({ "issue:octo/app#9": "closed" }), gm), RULES);
    expect(gm.trashed).toEqual([]);
    expect(reviewed(db, "s1")).not.toBeNull();
    expect(rows(db, "s1").map((a) => [a.kind, a.status])).toEqual([["resolve", "resolved"]]);
  });

  it("names the gate when mailbox writes are off, and still acknowledges", async () => {
    process.env["MIND_MAILBOX_WRITE_ENABLED"] = "false";
    const db = setup("send");
    mail(db, "s1", "octo/app/pull/1@github.com");
    const gm = new FakeGmail();
    await runResolution(db, registry(new FakeGitHub({ "pr:octo/app#1": "merged" }), gm), RULES);
    expect(gm.trashed).toEqual([]);
    expect(reviewed(db, "s1")).not.toBeNull();
    expect(rows(db, "s1")[0]?.status).toBe("trash_blocked");
    expect(resolvedEvents(db)[0]).toMatchObject({
      outcome: "blocked",
      gate: "mailbox_write_disabled",
    });
  });

  it("leaves a held signal alone: a sensitive topic or a reply draft waiting", async () => {
    const db = setup("send");
    mail(db, "s1", "octo/app/pull/1@github.com");
    mail(db, "s2", "octo/app/pull/1/c2@github.com");
    db.insert(schema.events)
      .values({
        id: "e1",
        actor: "system",
        kind: "signal.processed",
        payload: JSON.stringify({ signalId: "s1", sensitive: ["legal"] }),
      })
      .run();
    db.insert(schema.actions)
      .values({
        id: "a2",
        signalId: "s2",
        kind: "reply",
        payload: "{}",
        status: "proposed",
        adapter: "gmail",
      })
      .run();
    const gm = new FakeGmail();
    await runResolution(db, registry(new FakeGitHub({ "pr:octo/app#1": "merged" }), gm), RULES);
    expect(gm.trashed).toEqual([]);
    expect(reviewed(db, "s1")).toBeNull();
    expect(reviewed(db, "s2")).toBeNull();
    expect(rows(db, "s2").find((a) => a.kind === "reply")?.status).toBe("proposed");
    expect(resolvedEvents(db).map((e) => e["outcome"])).toEqual(["held", "held"]);
  });

  it("records a failed move without retrying it as a reply, and without touching reply counts", async () => {
    const db = setup("send");
    mail(db, "s1", "octo/app/pull/1@github.com");
    const gm = new FakeGmail();
    gm.fail = true;
    await runResolution(db, registry(new FakeGitHub({ "pr:octo/app#1": "merged" }), gm), RULES);
    const a = rows(db, "s1")[0];
    expect(a?.status).toBe("trash_error");
    expect(["proposed", "sent", "discarded", "dismissed", "failed"]).not.toContain(a?.status);
  });

  it("does nothing for a PR that is open or unreadable, a signal with no key, or one outside a resolve Direction", async () => {
    const db = setup("send");
    mail(db, "s1", "octo/app/pull/1@github.com");
    mail(db, "s2", "octo/app/pull/2@github.com");
    mail(db, "s3", "someone@example.test");
    mail(db, "s4", "octo/app/pull/4@github.com", { directionId: null });
    const gh = new FakeGitHub({ "pr:octo/app#1": "open" });
    const gm = new FakeGmail();
    await runResolution(db, registry(gh, gm), RULES);
    expect(gm.trashed).toEqual([]);
    expect(resolvedEvents(db)).toEqual([]);
    expect(gh.asked.flat().sort()).toEqual(["pr:octo/app#1", "pr:octo/app#2"]);
  });

  it("asks GitHub about at most 50 keys a pass", async () => {
    const db = setup("send");
    for (let n = 1; n <= 60; n++) mail(db, `s${n}`, `octo/app/pull/${n}@github.com`);
    const gh = new FakeGitHub({});
    await runResolution(db, registry(gh, new FakeGmail()), RULES);
    expect(gh.asked.flat()).toHaveLength(50);
  });

  it("asks each GitHub account in turn about what the first could not read", async () => {
    const db = setup("send");
    mail(db, "s1", "octo/work/pull/1@github.com");
    const personal = new FakeGitHub({});
    const work = new FakeGitHub({ "pr:octo/work#1": "merged" });
    Object.assign(work, { id: "github:work" });
    const gm = new FakeGmail();
    const r = new AdapterRegistry();
    r.register(personal);
    r.register(work);
    r.register(gm);
    await runResolution(db, r, RULES);
    expect(personal.asked).toEqual([["pr:octo/work#1"]]);
    expect(work.asked).toEqual([["pr:octo/work#1"]]);
    expect(gm.trashed).toEqual(["gm-s1"]);
  });

  it("skips quietly when no GitHub adapter can report state", async () => {
    const db = setup("send");
    mail(db, "s1", "octo/app/pull/1@github.com");
    const r = new AdapterRegistry();
    r.register(new FakeGmail());
    expect(await runResolution(db, r, RULES)).toMatchObject({ checked: 0, resolved: 0 });
  });
});

describe("loadResolveRules", () => {
  it("reads the rules from the Direction files, keyed by Direction id", () => {
    const dir = mkdtempSync(join(tmpdir(), "mind-prr-dirs-"));
    mkdirSync(join(dir, "work"));
    writeFileSync(
      join(dir, "work", "github-notifications.yaml"),
      [
        "name: github-notifications",
        "scope: { kind: person, value: notifications@github.test }",
        "posture: surface",
        "autonomy: observe",
        "standard: s",
        "resolve:",
        "  - when: pr_closed",
        "    do: trash",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "work", "plain.yaml"),
      "name: plain\nscope: { kind: topic, value: x }\nposture: surface\nautonomy: observe\nstandard: s\n",
    );
    const rules = loadResolveRules(dir);
    expect([...rules.entries()]).toEqual([
      ["work/github-notifications", [{ when: "pr_closed", do: "trash" }]],
    ]);
  });
});

describe("runResolution: on_absorb", () => {
  const ABSORB = new Map<string, ResolveRule[]>([
    ["work/github-notifications", [{ when: "on_absorb", do: "trash" }]],
  ]);
  const absorbed = (db: Db, id: string, over: Partial<typeof schema.signals.$inferInsert> = {}) =>
    mail(db, id, `promo/${id}@example.test`, { disposition: "absorbed", ...over });
  // No GitHub adapter is registered: the rule must not depend on one.
  const gmailOnly = (gm: FakeGmail): AdapterRegistry => {
    const r = new AdapterRegistry();
    r.register(gm);
    return r;
  };

  it("at send: moves an absorbed email to Trash, once, and records why", async () => {
    const db = setup("send");
    absorbed(db, "s1");
    const gm = new FakeGmail();
    await runResolution(db, gmailOnly(gm), ABSORB);
    expect(gm.trashed).toEqual(["gm-s1"]);
    expect(reviewed(db, "s1")).not.toBeNull();
    expect(rows(db, "s1").map((a) => [a.kind, a.status])).toEqual([["trash", "trashed"]]);
    expect(resolvedEvents(db)).toEqual([
      expect.objectContaining({
        signalId: "s1",
        key: null,
        rule: "on_absorb",
        outcome: "trash",
        directionId: "work/github-notifications",
      }),
    ]);
    await runResolution(db, gmailOnly(gm), ABSORB);
    expect(gm.trashed).toEqual(["gm-s1"]);
  });

  it("at observe: records what it would do and changes nothing", async () => {
    const db = setup("observe");
    absorbed(db, "s1");
    const gm = new FakeGmail();
    await runResolution(db, gmailOnly(gm), ABSORB);
    expect(gm.trashed).toEqual([]);
    expect(reviewed(db, "s1")).toBeNull();
    expect(rows(db, "s1").map((a) => [a.kind, a.status])).toEqual([["trash", "observed"]]);
    expect(resolvedEvents(db)[0]).toMatchObject({ outcome: "observe", would: "trash" });
  });

  it("at draft: waits for approval, then trashes on approve and can restore", async () => {
    const db = setup("draft");
    absorbed(db, "s1");
    const gm = new FakeGmail();
    const reg = gmailOnly(gm);
    await runResolution(db, reg, ABSORB);
    expect(gm.trashed).toEqual([]);
    const pending = rows(db, "s1")[0];
    expect(pending?.status).toBe("trash_pending");
    expect(await approveTrash(db, reg, pending?.id ?? "")).toEqual({ ok: true, status: "trashed" });
    expect(gm.trashed).toEqual(["gm-s1"]);
    expect(await restoreTrash(db, reg, pending?.id ?? "")).toEqual({
      ok: true,
      status: "restored",
    });
    expect(gm.restored).toEqual(["gm-s1"]);
  });

  it("names the gate when the mailbox-write switch is off, and moves nothing", async () => {
    process.env["MIND_MAILBOX_WRITE_ENABLED"] = "false";
    const db = setup("send");
    absorbed(db, "s1");
    const gm = new FakeGmail();
    await runResolution(db, gmailOnly(gm), ABSORB);
    expect(gm.trashed).toEqual([]);
    expect(resolvedEvents(db)[0]).toMatchObject({
      outcome: "blocked",
      gate: "mailbox_write_disabled",
    });
  });

  it("leaves alone anything not absorbed, anything in a Thought, and calendar events", async () => {
    const db = setup("send");
    absorbed(db, "promoted", { disposition: "promoted" });
    absorbed(db, "escalated", { disposition: "escalated" });
    absorbed(db, "filed", { disposition: "filed" });
    absorbed(db, "event", { kind: "event" });
    db.insert(schema.thoughts)
      .values({ id: "t1", title: "t", state: "active", directionId: "work/github-notifications" })
      .run();
    absorbed(db, "linked", { thoughtId: "t1" });
    const gm = new FakeGmail();
    await runResolution(db, gmailOnly(gm), ABSORB);
    expect(gm.trashed).toEqual([]);
    expect(resolvedEvents(db)).toEqual([]);
  });

  it("holds a signal with a sensitive topic or a reply waiting", async () => {
    const db = setup("send");
    absorbed(db, "s1");
    absorbed(db, "s2");
    db.insert(schema.events)
      .values({
        id: "e1",
        actor: "system",
        kind: "signal.processed",
        payload: JSON.stringify({ signalId: "s1", sensitive: ["legal"] }),
      })
      .run();
    db.insert(schema.actions)
      .values({
        id: "a2",
        signalId: "s2",
        kind: "reply",
        payload: "{}",
        status: "proposed",
        adapter: "gmail",
      })
      .run();
    const gm = new FakeGmail();
    await runResolution(db, gmailOnly(gm), ABSORB);
    expect(gm.trashed).toEqual([]);
    expect(resolvedEvents(db).map((e) => e["outcome"])).toEqual(["held", "held"]);
  });

  it("does not move mail from an adapter that cannot trash", async () => {
    const db = setup("send");
    absorbed(db, "s1", { adapter: "chat" });
    const gm = new FakeGmail();
    await runResolution(db, gmailOnly(gm), ABSORB);
    expect(gm.trashed).toEqual([]);
    expect(resolvedEvents(db)[0]).toMatchObject({ gate: "adapter_cannot_trash" });
  });
});

describe("moveSignalToTrash (acknowledge → Trash)", () => {
  it("moves the email and records the move as acknowledged", async () => {
    const db = setup("observe");
    mail(db, "s1", "m1");
    const gm = new FakeGmail();
    const r = await moveSignalToTrash(db, registry(new FakeGitHub({}), gm), "s1");
    expect(r).toEqual({ ok: true, status: "trashed" });
    expect(gm.trashed).toEqual(["gm-s1"]);
    const action = rows(db, "s1").find((a) => a.kind === "trash");
    expect(action?.status).toBe("trashed");
    expect(JSON.parse(action?.payload ?? "{}")).toMatchObject({ rule: "acknowledge" });
    expect(
      db
        .select()
        .from(schema.events)
        .all()
        .some((e) => e.kind === "signal.trashed"),
    ).toBe(true);
  });

  it("refuses when the signal's adapter cannot trash", async () => {
    const db = setup("observe");
    mail(db, "s1", "m1", { adapter: "chat" });
    const r = await moveSignalToTrash(db, new AdapterRegistry(), "s1");
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(rows(db, "s1").filter((a) => a.kind === "trash")).toEqual([]);
  });

  it("refuses while a reply to the signal is still proposed", async () => {
    const db = setup("observe");
    mail(db, "s1", "m1");
    db.insert(schema.actions)
      .values({
        id: "a1",
        signalId: "s1",
        kind: "reply",
        payload: "{}",
        status: "proposed",
        adapter: "gmail",
      })
      .run();
    const gm = new FakeGmail();
    const r = await moveSignalToTrash(db, registry(new FakeGitHub({}), gm), "s1");
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(gm.trashed).toEqual([]);
  });

  it("refuses while paused, whatever the switch says", async () => {
    const db = setup("observe");
    mail(db, "s1", "m1");
    pause();
    try {
      const gm = new FakeGmail();
      const r = await moveSignalToTrash(db, registry(new FakeGitHub({}), gm), "s1");
      expect(r).toMatchObject({ ok: false, status: 409 });
      expect(gm.trashed).toEqual([]);
    } finally {
      resume();
    }
  });

  it("reports a provider failure as trash_error, like a rule-driven move", async () => {
    const db = setup("observe");
    mail(db, "s1", "m1");
    const gm = new FakeGmail();
    gm.fail = true;
    const r = await moveSignalToTrash(db, registry(new FakeGitHub({}), gm), "s1");
    expect(r).toMatchObject({ ok: false, status: 502 });
    expect(rows(db, "s1").find((a) => a.kind === "trash")?.status).toBe("trash_error");
  });
});
