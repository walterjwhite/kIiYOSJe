import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Adapter, NewSignal } from "@mind/core";
import * as schema from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

process.env["MIND_TEST_TOKEN"] = "test-token";
const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);
const KEYS = [
  "MIND_CONFIG_DIR",
  "MIND_DATA_DIR",
  "MIND_SEND_ENABLED",
  "MIND_MAILBOX_WRITE_ENABLED",
];
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
  process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-res-"));
  process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-res-data-"));
  delete process.env["MIND_SEND_ENABLED"];
  delete process.env["MIND_MAILBOX_WRITE_ENABLED"];
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

class FakeGmail implements Adapter {
  readonly id = "gmail";
  readonly capabilities = { canSend: true, canStream: false, canTrash: true };
  trashed: string[] = [];
  restored: string[] = [];
  async start(_s: (s: NewSignal) => void): Promise<void> {}
  async stop(): Promise<void> {}
  async trash(id: string): Promise<void> {
    this.trashed.push(id);
  }
  async untrash(id: string): Promise<void> {
    this.restored.push(id);
  }
}

function setup() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  const gmail = new FakeGmail();
  const adapters = new AdapterRegistry();
  adapters.register(gmail);
  db.insert(schema.directions)
    .values({
      id: "work/github-notifications",
      name: "github-notifications",
      scopeKind: "person",
      scopeValue: "notifications@github.test",
      posture: "surface",
      standard: "s",
      autonomy: "draft",
      confidenceMin: 0.6,
      enabled: true,
      version: 1,
    })
    .run();
  db.insert(schema.signals)
    .values({
      id: "s1",
      adapter: "gmail",
      externalId: "gm-1",
      sender: "notifications@github.test",
      recipients: "[]",
      kind: "email",
      subject: "Re: [octo/app] Fix (PR #1)",
      body: "b",
      receivedAt: new Date().toISOString(),
      disposition: "promoted",
      dedupeKey: "message-id:octo/app/pull/1@github.com",
      directionId: "work/github-notifications",
    })
    .run();
  db.insert(schema.actions)
    .values({
      id: "t1",
      signalId: "s1",
      kind: "trash",
      payload: JSON.stringify({ key: "pr:octo/app#1", state: "merged", rule: "pr_closed" }),
      status: "trash_pending",
      adapter: "gmail",
    })
    .run();
  return { db, gmail, app: buildApp(db, adapters) };
}
const headers = () => ({
  Authorization: `Bearer ${auth.getToken()}`,
  "Content-Type": "application/json",
});

describe("/admin/sending", () => {
  it("is off by default, turns on and off, and records each change", async () => {
    const { db, app } = setup();
    const get = async () =>
      (await (await app.request("/admin/sending", { headers: headers() })).json()) as {
        send: { enabled: boolean; locked: boolean };
        mailboxWrite: { enabled: boolean; locked: boolean };
        acknowledgeTrash: { enabled: boolean; locked: boolean };
      };
    expect(await get()).toEqual({
      send: { enabled: false, locked: false },
      mailboxWrite: { enabled: false, locked: false },
      acknowledgeTrash: { enabled: false, locked: false },
    });
    const put = (body: unknown) =>
      app.request("/admin/sending", {
        method: "PUT",
        headers: headers(),
        body: JSON.stringify(body),
      });
    expect((await put({ mailboxWriteEnabled: true })).status).toBe(200);
    expect((await get()).mailboxWrite.enabled).toBe(true);
    expect((await get()).send.enabled).toBe(false);
    expect(schema.mailboxWriteEnabled()).toBe(true);
    const changes = db
      .select()
      .from(schema.events)
      .all()
      .filter((e) => e.kind === "sending.changed")
      .map((e) => JSON.parse(e.payload));
    expect(changes).toEqual([{ field: "mailboxWriteEnabled", enabled: true }]);
  });

  it("refuses to change a switch the environment sets", async () => {
    const { app } = setup();
    process.env["MIND_SEND_ENABLED"] = "false";
    const res = await app.request("/admin/sending", {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ sendEnabled: true }),
    });
    expect(res.status).toBe(409);
    expect(schema.globalSendEnabled()).toBe(false);
  });

  it("requires the token", async () => {
    const { app } = setup();
    expect((await app.request("/admin/sending")).status).toBe(401);
  });
});

describe("/resolutions", () => {
  it("lists what waits for approval, with what it is about", async () => {
    const { app } = setup();
    const list = (await (
      await app.request("/resolutions", { headers: headers() })
    ).json()) as Array<Record<string, unknown>>;
    expect(list).toEqual([
      expect.objectContaining({
        id: "t1",
        signalId: "s1",
        status: "trash_pending",
        key: "pr:octo/app#1",
        state: "merged",
        subject: "Re: [octo/app] Fix (PR #1)",
      }),
    ]);
  });

  it("will not move mail to Trash while mailbox writes are off, then does once on, and restores", async () => {
    const { db, gmail, app } = setup();
    const post = (path: string) => app.request(path, { method: "POST", headers: headers() });
    const refused = await post("/resolutions/t1/trash");
    expect(refused.status).toBe(409);
    expect(gmail.trashed).toEqual([]);

    process.env["MIND_MAILBOX_WRITE_ENABLED"] = "true";
    expect((await post("/resolutions/t1/trash")).status).toBe(200);
    expect(gmail.trashed).toEqual(["gm-1"]);
    expect(db.select().from(schema.actions).where(eq(schema.actions.id, "t1")).get()?.status).toBe(
      "trashed",
    );
    expect((await post("/resolutions/t1/restore")).status).toBe(200);
    expect(gmail.restored).toEqual(["gm-1"]);
  });

  it("hides a moved email once it is cleared from the digest, but never a pending move", async () => {
    const { db, app } = setup();
    const clear = (itemId: string) =>
      db
        .insert(schema.events)
        .values({
          id: `e-${itemId}`,
          actor: "user",
          kind: "digest.dismissed",
          payload: JSON.stringify({ itemId }),
        })
        .run();
    const list = async () =>
      (await (await app.request("/resolutions", { headers: headers() })).json()) as Array<{
        id: string;
      }>;

    // A move still waiting for approval is a decision: clearing must not hide it.
    clear("t1");
    expect((await list()).map((r) => r.id)).toEqual(["t1"]);

    db.update(schema.actions)
      .set({ status: "trashed", sentAt: new Date().toISOString() })
      .where(eq(schema.actions.id, "t1"))
      .run();
    expect(await list()).toEqual([]);
  });

  it("keeps the email when asked, and then has nothing left to do", async () => {
    const { gmail, app } = setup();
    const post = (path: string) => app.request(path, { method: "POST", headers: headers() });
    expect((await post("/resolutions/t1/keep")).status).toBe(200);
    expect((await post("/resolutions/t1/trash")).status).toBe(409);
    expect(gmail.trashed).toEqual([]);
  });

  it("does not let a reply action be trashed through this route", async () => {
    const { db, gmail, app } = setup();
    db.insert(schema.actions)
      .values({
        id: "r1",
        signalId: "s1",
        kind: "reply",
        payload: "{}",
        status: "proposed",
        adapter: "gmail",
      })
      .run();
    process.env["MIND_MAILBOX_WRITE_ENABLED"] = "true";
    const res = await app.request("/resolutions/r1/trash", { method: "POST", headers: headers() });
    expect(res.status).toBe(409);
    expect(gmail.trashed).toEqual([]);
  });
});
