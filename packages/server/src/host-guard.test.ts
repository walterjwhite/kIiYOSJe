import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";
import { hostAllowed, originAllowed } from "./host-guard.js";

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-host-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-host-data-"));

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

function app() {
  const sqlite = new Database(":memory:");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return buildApp(db, new AdapterRegistry());
}

const authHeaders = () => ({ Authorization: `Bearer ${auth.getToken()}` });

afterEach(() => {
  delete process.env["MIND_ALLOWED_HOSTS"];
  delete process.env["MIND_ALLOWED_ORIGINS"];
});

describe("hostAllowed", () => {
  it("accepts localhost and IP addresses", () => {
    for (const host of [
      "localhost",
      "LOCALHOST",
      "127.0.0.1",
      "192.168.1.20",
      "[::1]",
      "app.localhost",
    ]) {
      expect(hostAllowed(host, {})).toBe(true);
    }
  });

  it("refuses any other name, which is what a DNS rebinding attack presents", () => {
    for (const host of [
      "evil.example",
      "127.0.0.1.evil.example",
      "localhost.evil.example",
      "mind",
    ]) {
      expect(hostAllowed(host, {})).toBe(false);
    }
  });

  it("accepts a name the operator lists, and only that name", () => {
    const env = { MIND_ALLOWED_HOSTS: "mind.lan, Other.lan" };
    expect(hostAllowed("mind.lan", env)).toBe(true);
    expect(hostAllowed("other.lan", env)).toBe(true);
    expect(hostAllowed("evil.lan", env)).toBe(false);
  });
});

describe("originAllowed", () => {
  it("accepts a request with no Origin, which is how the editor, the CLI, and the phone call", () => {
    expect(originAllowed(undefined, {})).toBe(true);
  });

  it("refuses every Origin unless the operator lists it, including the string null", () => {
    expect(originAllowed("https://evil.example", {})).toBe(false);
    expect(originAllowed("null", {})).toBe(false);
    expect(originAllowed("http://127.0.0.1:8787", {})).toBe(false);
    expect(originAllowed("https://mind.lan", { MIND_ALLOWED_ORIGINS: "https://mind.lan" })).toBe(
      true,
    );
  });
});

describe("the server refuses a hostile Host or Origin before it looks at the token", () => {
  it("serves a normal request to localhost", async () => {
    const res = await app().request("http://127.0.0.1:8787/health", { headers: authHeaders() });
    expect(res.status).toBe(200);
  });

  it("refuses a Host that is a name, even with a valid token", async () => {
    const res = await app().request("http://evil.example:8787/health", { headers: authHeaders() });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Host not allowed" });
  });

  it("refuses a browser Origin, even with a valid token", async () => {
    const res = await app().request("http://127.0.0.1:8787/health", {
      headers: { ...authHeaders(), Origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Origin not allowed" });
  });

  it("guards the pairing route too, which takes no token", async () => {
    const res = await app().request("http://evil.example/devices/pair", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(403);
  });

  it("never sends CORS headers, and answers a preflight with a refusal", async () => {
    const a = app();
    const ok = await a.request("http://127.0.0.1/health", { headers: authHeaders() });
    expect(ok.headers.get("access-control-allow-origin")).toBeNull();
    const preflight = await a.request("http://127.0.0.1/health", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" },
    });
    expect(preflight.status).toBe(403);
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("accepts a Host and Origin the operator listed", async () => {
    process.env["MIND_ALLOWED_HOSTS"] = "mind.lan";
    process.env["MIND_ALLOWED_ORIGINS"] = "https://mind.lan";
    const res = await app().request("http://mind.lan/health", {
      headers: { ...authHeaders(), Origin: "https://mind.lan" },
    });
    expect(res.status).toBe(200);
  });
});
