import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { PackManager } from "@mind/adapters";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-ad-data-"));

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(HERE, "..", "..", "core", "migrations");
const FIXTURE = join(HERE, "..", "..", "adapters", "src", "packs", "fixtures", "fake-pack");

let live = true;
let managers: PackManager[] = [];

function setup() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  const registry = new AdapterRegistry();
  const packs = new PackManager({
    registry,
    sink: () => {},
    record: (kind, payload) => {
      db.insert(schema.events)
        .values({ id: schema.newId(), actor: "system", kind, payload: JSON.stringify(payload) })
        .run();
    },
    packOptions: { startTimeoutMs: 3000, backoffMs: () => 10 },
  });
  managers.push(packs);
  return { db, registry, app: buildApp(db, registry, { packs, liveAllowed: () => live }) };
}
type Setup = ReturnType<typeof setup>;

const headers = () => ({
  Authorization: `Bearer ${auth.getToken()}`,
  "Content-Type": "application/json",
});
const call = (app: Setup["app"], method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: headers(),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

function source(edit: (m: Record<string, unknown>) => void = () => {}): string {
  const dir = mkdtempSync(join(tmpdir(), "mind-ad-src-"));
  cpSync(FIXTURE, dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, "adapter.json"), "utf8")) as Record<
    string,
    unknown
  >;
  edit(manifest);
  writeFileSync(join(dir, "adapter.json"), JSON.stringify(manifest));
  return dir;
}

interface Listing {
  platform: string;
  liveAllowed: boolean;
  builtIn: Array<{ id: string }>;
  packs: Array<{ id: string; enabled: boolean; sendEnabled: boolean; status: { state: string } }>;
}
const list = async (app: Setup["app"]) =>
  (await (await call(app, "GET", "/adapters")).json()) as Listing;

beforeEach(() => {
  live = true;
  managers = [];
  process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-ad-config-"));
  writeFileSync(
    join(process.env["MIND_CONFIG_DIR"], "credentials.yml"),
    "fake-pack:\n  apiKey: k\n",
  );
});
afterEach(async () => {
  await Promise.all(managers.map((m) => m.stopAll()));
  delete process.env["MIND_CONFIG_DIR"];
});

describe("/adapters", () => {
  it("needs the token", async () => {
    const { app } = setup();
    expect((await app.request("/adapters")).status).toBe(401);
    expect((await app.request("/adapters/install", { method: "POST", body: "{}" })).status).toBe(
      401,
    );
  });

  it("lists built-in sources and installed packs, and the platform", async () => {
    const { app, registry } = setup();
    registry.register({
      id: "github",
      capabilities: { canSend: false, canStream: false },
      start: async () => {},
      stop: async () => {},
    });
    const before = await list(app);
    expect(before.builtIn.map((a) => a.id)).toEqual(["github"]);
    expect(before.packs).toEqual([]);
    expect(before.platform).toBe(process.platform);
    await call(app, "POST", "/adapters/install", { path: source() });
    const after = await list(app);
    expect(after.packs).toMatchObject([
      { id: "fake-pack", enabled: false, status: { state: "disabled" } },
    ]);
  });
});

describe("inspect and install", () => {
  it("shows the manifest before anything is copied", async () => {
    const { app } = setup();
    const res = await call(app, "POST", "/adapters/inspect", { path: source() });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      summary: { id: "fake-pack", publisher: "mind tests", canSend: true },
      problems: [],
    });
    expect((await list(app)).packs).toEqual([]);
  });

  it("refuses a relative path, a missing folder, and a bad manifest, with a message about the pack", async () => {
    const { app } = setup();
    expect((await call(app, "POST", "/adapters/inspect", { path: "relative/dir" })).status).toBe(
      400,
    );
    const missing = await call(app, "POST", "/adapters/inspect", {
      path: join(tmpdir(), "no-such-pack-dir"),
    });
    expect(missing.status).toBe(422);
    const bad = await call(app, "POST", "/adapters/install", {
      path: source((m) => (m["entry"] = "../x.mjs")),
    });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { error: string }).error).toContain("entry");
  });

  it("will not take a built-in id or an id twice", async () => {
    const { app } = setup();
    const gmail = await call(app, "POST", "/adapters/install", {
      path: source((m) => (m["id"] = "gmail")),
    });
    expect(gmail.status).toBe(422);
    expect((await call(app, "POST", "/adapters/install", { path: source() })).status).toBe(200);
    expect((await call(app, "POST", "/adapters/install", { path: source() })).status).toBe(422);
  });
});

describe("enable, send switch, disable, remove", () => {
  it("runs the whole life of a pack, with sends off until the switch is turned on", async () => {
    const { app, registry } = setup();
    await call(app, "POST", "/adapters/install", { path: source() });
    expect((await call(app, "POST", "/adapters/fake-pack/enable")).status).toBe(200);
    expect((await list(app)).packs[0]).toMatchObject({
      enabled: true,
      sendEnabled: false,
      status: { state: "observe" },
    });
    expect(registry.get("fake-pack")?.send).toBeUndefined();

    expect((await call(app, "POST", "/adapters/fake-pack/send", { enabled: true })).status).toBe(
      200,
    );
    expect(registry.get("fake-pack")?.send).toBeDefined();
    expect((await list(app)).packs[0]).toMatchObject({
      sendEnabled: true,
      status: { state: "ok" },
    });

    expect((await call(app, "POST", "/adapters/fake-pack/disable")).status).toBe(200);
    expect(registry.get("fake-pack")).toBeUndefined();
    expect((await list(app)).packs[0]).toMatchObject({ enabled: false, sendEnabled: false });

    expect((await call(app, "DELETE", "/adapters/fake-pack")).status).toBe(200);
    expect(existsSync(join(process.env["MIND_CONFIG_DIR"] ?? "", "adapters", "fake-pack"))).toBe(
      false,
    );
    expect((await list(app)).packs).toEqual([]);
  });

  it("will not enable a pack when live adapters are off, or switch send on before enabling", async () => {
    const { app, registry } = setup();
    await call(app, "POST", "/adapters/install", { path: source() });
    const send = await call(app, "POST", "/adapters/fake-pack/send", { enabled: true });
    expect(send.status).toBe(422);
    live = false;
    const enable = await call(app, "POST", "/adapters/fake-pack/enable");
    expect(enable.status).toBe(422);
    expect(registry.get("fake-pack")).toBeUndefined();
    expect((await list(app)).liveAllowed).toBe(false);
  });

  it("refuses ids that are not pack ids, and bad bodies", async () => {
    const { app } = setup();
    expect((await call(app, "POST", "/adapters/..%2Fx/enable")).status).toBe(422);
    expect((await call(app, "DELETE", "/adapters/Bad_Id")).status).toBe(422);
    await call(app, "POST", "/adapters/install", { path: source() });
    expect((await call(app, "POST", "/adapters/fake-pack/send", { enabled: "yes" })).status).toBe(
      400,
    );
  });

  it("writes one event per change, with ids and counts only", async () => {
    const { app, db } = setup();
    await call(app, "POST", "/adapters/install", { path: source() });
    await call(app, "POST", "/adapters/fake-pack/enable");
    await call(app, "POST", "/adapters/fake-pack/send", { enabled: true });
    await call(app, "POST", "/adapters/fake-pack/disable");
    const rows = db
      .select()
      .from(schema.events)
      .all()
      .filter((e) => e.kind.startsWith("adapter.pack_"));
    expect(rows.map((e) => e.kind)).toEqual(
      expect.arrayContaining([
        "adapter.pack_installed",
        "adapter.pack_enabled",
        "adapter.pack_send_switch",
        "adapter.pack_disabled",
      ]),
    );
    const text = rows.map((e) => e.payload).join(" ");
    expect(text).not.toContain("person@example.test");
    expect(text).not.toContain("Please clarify");
  });
});

describe("/health", () => {
  it("reports a running pack's own state, version and publisher", async () => {
    const { app } = setup();
    await call(app, "POST", "/adapters/install", { path: source() });
    await call(app, "POST", "/adapters/fake-pack/enable");
    const health = (await (await call(app, "GET", "/health")).json()) as {
      adapters: Array<{
        id: string;
        status?: { state: string; version: string; publisher: string };
      }>;
    };
    expect(health.adapters.find((a) => a.id === "fake-pack")?.status).toMatchObject({
      state: "observe",
      version: "1.0.0",
      publisher: "mind tests",
    });
  });
});
