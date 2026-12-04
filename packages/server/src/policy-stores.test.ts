/**
 * GET/PUT /policies and /effectors — the YAML stores behind the Policy and
 * Effectors panels. Writes validate against the schema and land in the YAML
 * files; the in-memory store reloads so the change is live immediately.
 */

import { mkdtempSync } from "node:fs";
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
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-store-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-store-data-"));
process.env["MIND_POLICIES_DIR"] = mkdtempSync(join(tmpdir(), "mind-store-policies-"));
process.env["MIND_EFFECTORS_DIR"] = mkdtempSync(join(tmpdir(), "mind-store-effectors-"));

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

const headers = () => ({
  Authorization: `Bearer ${auth.getToken()}`,
  "Content-Type": "application/json",
});

const POLICY = `name: agent-run
governs: agent:run
enabled: true
limits:
  - kind: rate
    per: day
    max: 100
`;

const EFFECTOR = `name: review-request
steps:
  - kind: modelCall
    capability: agent:run
    policy: agent-run
`;

describe("policy and effector stores", () => {
  it("lists empty stores and their problems", async () => {
    const { app } = appAndDb();
    const res = await app.request("/policies", { headers: headers() });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { policies: unknown[]; problems: unknown[] };
    expect(body.policies).toEqual([]);
    expect(body.problems).toEqual([]);
  });

  it("PUT writes a policy file and GET reads it back", async () => {
    const { app } = appAndDb();
    const put = await app.request("/policies/agent-run", {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ yaml: POLICY }),
    });
    expect(put.status).toBe(200);

    const get = await app.request("/policies/agent-run", { headers: headers() });
    expect(get.status).toBe(200);
    const body = (await get.json()) as {
      doc: { governs: string; enabled: boolean };
      yaml: string;
    };
    expect(body.doc.governs).toBe("agent:run");
    expect(body.doc.enabled).toBe(true);
    expect(body.yaml).toContain("agent:run");

    const list = (await (await app.request("/policies", { headers: headers() })).json()) as {
      policies: { id: string; enabled: boolean }[];
    };
    expect(list.policies[0]).toMatchObject({ id: "agent-run", enabled: true });
  });

  it("PUT accepts a document object and serializes schema defaults", async () => {
    const { app } = appAndDb();
    const res = await app.request("/policies/webhook-post", {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ name: "webhook-post", governs: "effector:webhook" }),
    });
    expect(res.status).toBe(200);
    const get = (await (
      await app.request("/policies/webhook-post", { headers: headers() })
    ).json()) as { doc: { enabled: boolean } };
    expect(get.doc.enabled).toBe(false);
  });

  it("rejects an invalid document and an unknown capability", async () => {
    const { app } = appAndDb();
    const bad = await app.request("/policies/bad", {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ name: "x", governs: "root:shell" }),
    });
    expect(bad.status).toBe(400);
    const notYaml = await app.request("/policies/bad2", {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ yaml: "name: [unclosed" }),
    });
    expect(notYaml.status).toBe(400);
  });

  it("writes and reads effectors the same way", async () => {
    const { app } = appAndDb();
    const put = await app.request("/effectors/review-request", {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ yaml: EFFECTOR }),
    });
    expect(put.status).toBe(200);
    const get = await app.request("/effectors/review-request", { headers: headers() });
    const body = (await get.json()) as { doc: { steps: unknown[] } };
    expect(body.doc.steps).toHaveLength(1);
  });

  it("404s on an unknown id and 400s on a path-escaping id", async () => {
    const { app } = appAndDb();
    expect((await app.request("/policies/nope", { headers: headers() })).status).toBe(404);
    const esc = await app.request("/policies/..%2Fevil", {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ yaml: POLICY }),
    });
    expect(esc.status).toBe(400);
  });
});
