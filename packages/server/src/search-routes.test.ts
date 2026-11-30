import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeEach, describe, expect, it } from "vitest";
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

beforeEach(() => {
  process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-search-config-"));
  process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-search-data-"));
});

function setup() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return { db, app: buildApp(db, new AdapterRegistry()) };
}
type Setup = ReturnType<typeof setup>;

const masterHeaders = () => ({ Authorization: `Bearer ${auth.getToken()}` });

function addSignal(db: Setup["db"], id: string, subject: string, body = "body") {
  db.insert(schema.signals)
    .values({
      id,
      adapter: "mail",
      externalId: id,
      sender: "alice@example.test",
      recipients: "[]",
      kind: "email",
      subject,
      body,
      receivedAt: "2026-03-10T09:00:00.000Z",
      dedupeKey: id,
    })
    .run();
}

async function pairDevice(app: Setup["app"], scopes: string[]) {
  const pairing = await app.request("/devices/pairing", {
    method: "POST",
    headers: { ...masterHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({ name: "phone", kind: "android", scopes }),
  });
  const { code } = (await pairing.json()) as { code: string };
  const paired = await app.request("/devices/pair", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  return ((await paired.json()) as { token: string }).token;
}

type Hit = { id: string; title: string; snippet: string; at: string };
type Results = { groups: { type: string; hits: Hit[] }[] };
const search = async (app: Setup["app"], q: string, headers = masterHeaders()) =>
  (await (await app.request(`/search?q=${encodeURIComponent(q)}`, { headers })).json()) as Results;

describe("/search", () => {
  it("requires the token", async () => {
    const { app } = setup();
    expect((await app.request("/search?q=x")).status).toBe(401);
  });

  it("returns grouped bm25-ranked hits with snippet excerpts", async () => {
    const { db, app } = setup();
    addSignal(db, "s1", "Deploy runbook", "Steps to deploy the service.");
    db.insert(schema.thoughts)
      .values({ id: "g1", title: "Ship the deploy pipeline", state: "goal" })
      .run();

    const out = await search(app, "deploy");
    expect(out.groups.map((g) => g.type)).toEqual(["signal", "goal"]);
    expect(out.groups[0]?.hits[0]).toMatchObject({ id: "s1", title: "Deploy runbook" });
    expect(out.groups[0]?.hits[0]?.snippet).toContain("<mark>deploy</mark>");
    expect(out.groups[1]?.hits[0]).toMatchObject({ id: "g1" });
  });

  it("ORs terms and survives FTS5 metacharacters", async () => {
    const { db, app } = setup();
    addSignal(db, "s1", "deploy runbook");
    addSignal(db, "s2", "rollback plan");
    const out = await search(app, "deploy rollback");
    expect(out.groups[0]?.hits.map((h) => h.id).sort()).toEqual(["s1", "s2"]);
    const weird = await search(app, '( " :');
    expect(weird.groups).toEqual([]);
  });

  it("returns empty groups for an empty query", async () => {
    const { db, app } = setup();
    addSignal(db, "s1", "anything");
    expect((await search(app, "")).groups).toEqual([]);
    expect((await search(app, "   ")).groups).toEqual([]);
  });

  it("honours the per-group limit, capped at 50", async () => {
    const { db, app } = setup();
    for (let i = 0; i < 30; i++) addSignal(db, `s${i}`, `common subject ${i}`);
    const res = await app.request("/search?q=common&limit=5", { headers: masterHeaders() });
    const out = (await res.json()) as Results;
    expect(out.groups[0]?.hits).toHaveLength(5);
    const capped = await app.request("/search?q=common&limit=500", { headers: masterHeaders() });
    const cappedOut = (await capped.json()) as Results;
    expect(cappedOut.groups[0]?.hits.length).toBeLessThanOrEqual(50);
  });

  it("lets a paired device with read scope search, and hits carry only id/title/snippet/at", async () => {
    const { db, app } = setup();
    addSignal(db, "s1", "device searchable");
    const token = await pairDevice(app, ["read"]);
    const res = await app.request("/search?q=device", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const out = (await res.json()) as Results;
    expect(out.groups[0]?.hits[0]).toEqual({
      id: "s1",
      title: "device searchable",
      snippet: expect.stringContaining("device"),
      at: "2026-03-10T09:00:00.000Z",
    });
    expect(Object.keys(out.groups[0]?.hits[0] ?? {}).sort()).toEqual([
      "at",
      "id",
      "snippet",
      "title",
    ]);
  });
});
