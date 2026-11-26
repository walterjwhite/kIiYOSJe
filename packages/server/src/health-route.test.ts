/**
 * `/health` per-adapter shape (spec: adapters-onboarding, task 4): every adapter has
 * `state` and `lastSuccessAt`, a built-in adapter reports its own, and nothing in the
 * response carries a credential, an address, or a URL.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GitHubAdapter, GmessagesAdapter, JiraAdapter } from "@mind/adapters";
import type { Adapter } from "@mind/core";
import * as schema from "@mind/core";
import { resetCredentialCache } from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-health-data-"));

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);
const FAKE_TOKEN = "fake-token-for-health-tests";

interface AdapterLine {
  id: string;
  state: string;
  lastSuccessAt: string | null;
  reason?: string;
}

let configDir: string;
let previousConfigDir: string | undefined;
const registered: Adapter[] = [];

function openDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return db;
}

async function health(registry: AdapterRegistry): Promise<{ text: string; lines: AdapterLine[] }> {
  const app = buildApp(openDb(), registry);
  const res = await app.request("/health", {
    headers: { Authorization: `Bearer ${auth.getToken()}` },
  });
  expect(res.status).toBe(200);
  const text = await res.text();
  return { text, lines: (JSON.parse(text) as { adapters: AdapterLine[] }).adapters };
}

beforeEach(() => {
  previousConfigDir = process.env["MIND_CONFIG_DIR"];
  configDir = mkdtempSync(join(tmpdir(), "mind-health-config-"));
  process.env["MIND_CONFIG_DIR"] = configDir;
  for (const key of [
    "GITHUB_TOKEN",
    "MIND_GITHUB_TOKEN",
    "JIRA_SITE_URL",
    "JIRA_EMAIL",
    "JIRA_API_TOKEN",
  ]) {
    vi.stubEnv(key, undefined);
  }
  resetCredentialCache();
});

afterEach(async () => {
  for (const adapter of registered.splice(0)) await adapter.stop();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (previousConfigDir === undefined) delete process.env["MIND_CONFIG_DIR"];
  else process.env["MIND_CONFIG_DIR"] = previousConfigDir;
  resetCredentialCache();
  rmSync(configDir, { recursive: true, force: true });
});

describe("/health adapters", () => {
  it("always has state and lastSuccessAt, defaulting to ok and null", async () => {
    const registry = new AdapterRegistry();
    registry.register({
      id: "plain",
      capabilities: { canSend: false, canStream: false },
      start: async () => {},
      stop: async () => {},
    });
    const { lines } = await health(registry);
    expect(lines.find((line) => line.id === "plain")).toMatchObject({
      state: "ok",
      lastSuccessAt: null,
    });
  });

  it("reports built-in adapters as not configured, ok, or failing, without content", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.startsWith("https://jira.test")) return new Response("{}", { status: 503 });
        return Response.json({ login: "tester", items: [] });
      }),
    );
    const idle = new GmessagesAdapter(undefined, 60_000);
    const working = new GitHubAdapter(FAKE_TOKEN, 60_000, "default", "https://github.test");
    const failing = new JiraAdapter(
      { site: "https://jira.test", email: "me@mind.test", token: FAKE_TOKEN },
      60_000,
      "work",
    );
    const registry = new AdapterRegistry();
    for (const adapter of [idle, working, failing]) {
      registry.register(adapter);
      registered.push(adapter);
      await adapter.start(() => {});
    }

    const { text, lines } = await health(registry);
    const byId = new Map(lines.map((line) => [line.id, line]));

    expect(byId.get("gmessages")).toMatchObject({ state: "not configured", lastSuccessAt: null });
    expect(byId.get("gmessages")?.reason).toEqual(expect.any(String));

    const ok = byId.get("github");
    expect(ok?.state).toBe("ok");
    expect(Number.isNaN(Date.parse(ok?.lastSuccessAt ?? ""))).toBe(false);
    expect(ok?.reason).toBeUndefined();

    expect(byId.get("jira:work")).toMatchObject({ state: "failing", lastSuccessAt: null });
    expect(byId.get("jira:work")?.reason).toMatch(/503/);

    expect(text).not.toContain(FAKE_TOKEN);
    expect(text).not.toContain("me@mind.test");
    expect(text).not.toContain("jira.test");
  });
});
