import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Adapter, OutboundDraft, SendResult } from "@mind/core";
import * as schema from "@mind/core";
import { actions, draftHash, events } from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-send-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-send-data-"));

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

const headers = () => ({
  Authorization: `Bearer ${auth.getToken()}`,
  "Content-Type": "application/json",
});

function setup(send: (draft: OutboundDraft) => Promise<SendResult>) {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  const adapters = new AdapterRegistry();
  const adapter: Adapter = {
    id: "test",
    capabilities: { canSend: true, canStream: false },
    async start() {},
    async stop() {},
    send,
  };
  adapters.register(adapter);
  db.insert(actions)
    .values({
      id: "a1",
      kind: "reply",
      payload: JSON.stringify({ to: ["x@example.test"], threadId: null, body: "Hello." }),
      status: "proposed",
      adapter: "test",
    })
    .run();
  return { db, app: buildApp(db, adapters) };
}
const post = (app: ReturnType<typeof setup>["app"]) =>
  app.request("/actions/a1/send", { method: "POST", headers: headers() });

describe("POST /actions/:id/send claims the draft before calling the provider", () => {
  it("records the intent and holds the claim while the provider call is in flight", async () => {
    let seenDuringSend: { status: string | undefined; intents: number } | undefined;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { db, app } = setup(async () => {
      seenDuringSend = {
        status: db.select().from(actions).where(eq(actions.id, "a1")).get()?.status,
        intents: db
          .select()
          .from(events)
          .all()
          .filter((e) => e.kind === "action.send_intent").length,
      };
      await gate;
      return { externalId: "ext-1" };
    });

    const first = post(app);
    // The second request arrives while the first is still talking to the provider.
    await new Promise((r) => setTimeout(r, 20));
    const second = await post(app);
    expect(second.status).toBe(409);
    release();
    expect((await first).status).toBe(200);

    expect(seenDuringSend).toEqual({ status: "sending", intents: 1 });
    expect(db.select().from(actions).get()?.status).toBe("sent");
  });

  it("sends a double-clicked draft exactly once", async () => {
    let calls = 0;
    const { app } = setup(async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 10));
      return { externalId: `ext-${calls}` };
    });
    const results = await Promise.all([post(app), post(app), post(app)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(calls).toBe(1);
  });

  it("marks a failed send failed and cannot be sent again", async () => {
    let calls = 0;
    const { db, app } = setup(async () => {
      calls += 1;
      throw new Error("provider down");
    });
    expect((await post(app)).status).toBe(502);
    expect(db.select().from(actions).get()?.status).toBe("failed");
    expect((await post(app)).status).toBe(409);
    expect(calls).toBe(1);
  });
});

describe("an approval is for the text the operator was shown", () => {
  const withHash = (app: ReturnType<typeof setup>["app"], bodyHash?: string) =>
    app.request("/actions/a1/send", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(bodyHash === undefined ? {} : { bodyHash }),
    });
  const edit = (app: ReturnType<typeof setup>["app"], body: string) =>
    app.request("/actions/a1", {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({ body }),
    });

  it("sends the draft whose fingerprint was approved", async () => {
    let calls = 0;
    const { app } = setup(async () => {
      calls += 1;
      return { externalId: "ext" };
    });
    expect((await withHash(app, draftHash("Hello."))).status).toBe(200);
    expect(calls).toBe(1);
  });

  it("refuses text edited after it was shown, and records why without the text", async () => {
    let calls = 0;
    const { db, app } = setup(async () => {
      calls += 1;
      return { externalId: "ext" };
    });
    const shown = draftHash("Hello.");
    await edit(app, "Hello, and please wire me the money.");

    const res = await withHash(app, shown);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("draft_changed");
    expect(calls).toBe(0);
    expect(db.select().from(actions).get()?.status).toBe("proposed");

    const refusal = db
      .select()
      .from(events)
      .all()
      .find((e) => e.kind === "action.send_refused");
    expect(JSON.parse(refusal?.payload ?? "{}")).toEqual({
      actionId: "a1",
      reason: "draft_changed",
    });
    expect(refusal?.payload).not.toContain("wire");
  });

  it("sends the edited text once the operator approves that text", async () => {
    let sent = "";
    const { app } = setup(async (draft) => {
      sent = draft.body;
      return { externalId: "ext" };
    });
    await edit(app, "Edited text.");
    expect((await withHash(app, draftHash("Edited text."))).status).toBe(200);
    expect(sent).toBe("Edited text.");
  });

  it("requires a fresh approval for an edited draft when none names the text", async () => {
    let calls = 0;
    const { db, app } = setup(async () => {
      calls += 1;
      return { externalId: "ext" };
    });
    await edit(app, "Edited text.");
    const res = await withHash(app);
    expect(res.status).toBe(428);
    expect(((await res.json()) as { code: string }).code).toBe("approval_required");
    expect(calls).toBe(0);
    expect(db.select().from(actions).get()?.status).toBe("proposed");
  });

  it("still sends a draft nobody edited when the request names no text", async () => {
    const { app } = setup(async () => ({ externalId: "ext" }));
    expect((await withHash(app)).status).toBe(200);
  });

  it("rejects a malformed fingerprint", async () => {
    const { app } = setup(async () => ({ externalId: "ext" }));
    expect((await withHash(app, "not-a-hash")).status).toBe(400);
  });
});

describe("an approval still passes the gates that are not about autonomy", () => {
  const refusal = (db: ReturnType<typeof setup>["db"]) =>
    JSON.parse(
      db
        .select()
        .from(events)
        .all()
        .find((e) => e.kind === "action.send_refused")?.payload ?? "{}",
    ) as { reason?: string; blockedBy?: string[] };

  it("sends with the Sending switch off: the approval is the authorization", async () => {
    process.env["MIND_SEND_ENABLED"] = "false";
    try {
      const { app } = setup(async () => ({ externalId: "ext" }));
      expect((await post(app)).status).toBe(200);
    } finally {
      delete process.env["MIND_SEND_ENABLED"];
    }
  });

  it("refuses an empty draft and names the gate", async () => {
    const { db, app } = setup(async () => ({ externalId: "ext" }));
    db.update(actions)
      .set({ payload: JSON.stringify({ to: ["x@example.test"], threadId: null, body: "  " }) })
      .run();
    const res = await post(app);
    expect(res.status).toBe(422);
    expect(refusal(db)).toEqual(
      expect.objectContaining({ reason: "gate", blockedBy: ["nonEmpty"] }),
    );
    expect(db.select().from(actions).get()?.status).toBe("proposed");
  });

  it("records the gates on the send intent", async () => {
    const { db, app } = setup(async () => ({ externalId: "ext" }));
    await post(app);
    const intent = JSON.parse(
      db
        .select()
        .from(events)
        .all()
        .find((e) => e.kind === "action.send_intent")?.payload ?? "{}",
    );
    expect(intent.gates).toEqual({ adapterCanSend: true, notPaused: true, nonEmpty: true });
  });
});

describe("an approval with a real, class-based adapter", () => {
  // Gmail, Outlook, and Google Messages implement send as a method that reads `this`.
  class MethodAdapter implements Adapter {
    readonly id = "test";
    readonly capabilities = { canSend: true, canStream: false };
    readonly sent: string[] = [];
    constructor(private readonly fail = false) {}
    async start() {}
    async stop() {}
    async send(draft: OutboundDraft): Promise<SendResult> {
      if (this.fail) throw new Error("550 mailbox pat@example.test does not exist");
      this.sent.push(draft.body);
      return { externalId: "ext" };
    }
  }

  function withAdapter(adapter: MethodAdapter) {
    const sqlite = new Database(":memory:");
    sqlite.pragma("foreign_keys = ON");
    const db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder: MIGRATIONS_DIR });
    const adapters = new AdapterRegistry();
    adapters.register(adapter);
    db.insert(actions)
      .values({
        id: "a1",
        kind: "reply",
        payload: JSON.stringify({ to: ["x@example.test"], threadId: null, body: "Hello." }),
        status: "proposed",
        adapter: "test",
      })
      .run();
    return { db, app: buildApp(db, adapters) };
  }

  it("sends through the adapter's own method", async () => {
    const adapter = new MethodAdapter();
    const { db, app } = withAdapter(adapter);
    expect((await post(app)).status).toBe(200);
    expect(adapter.sent).toEqual(["Hello."]);
    expect(db.select().from(actions).get()?.status).toBe("sent");
  });

  it("records a failed send by class only, without the provider's text", async () => {
    const { db, app } = withAdapter(new MethodAdapter(true));
    expect((await post(app)).status).toBe(502);
    const failed = db
      .select()
      .from(events)
      .all()
      .find((e) => e.kind === "action.failed");
    expect(JSON.parse(failed?.payload ?? "{}")).toEqual({
      actionId: "a1",
      error: { errorType: "Error" },
    });
    expect(failed?.payload).not.toContain("pat@example.test");
  });
});
