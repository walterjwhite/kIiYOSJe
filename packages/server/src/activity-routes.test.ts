import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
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
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-act-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-act-data-"));
process.env["MIND_ACTIVITY_DIR"] = mkdtempSync(join(tmpdir(), "mind-act-activity-"));

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

function appWithDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return buildApp(db, new AdapterRegistry());
}

const headers = () => ({ Authorization: `Bearer ${auth.getToken()}` });

describe("GET /activity", () => {
  it("lists the weekly files newest first, with dir and week", async () => {
    const app = appWithDb();
    const dir = process.env["MIND_ACTIVITY_DIR"] as string;
    mkdirSync(join(dir, "2026", "10.October"), { recursive: true });
    mkdirSync(join(dir, "2026", "11.November"), { recursive: true });
    writeFileSync(join(dir, "2026", "10.October", "19"), "old\n");
    writeFileSync(join(dir, "2026", "11.November", "23"), "new\n");

    const res = await app.request("/activity", { headers: headers() });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      dir: string;
      entries: { path: string; week: string; modifiedAt: string | null }[];
    };
    expect(body.dir).toBe(dir);
    expect(body.entries.map((e) => e.week)).toEqual(["2026-11-23", "2026-10-19"]);
    expect(body.entries[0]?.path).toBe(join(dir, "2026", "11.November", "23"));
  });

  it("returns an empty list when the directory does not exist", async () => {
    process.env["MIND_ACTIVITY_DIR"] = mkdtempSync(join(tmpdir(), "mind-act-empty-"));
    const app = appWithDb();
    const res = await app.request("/activity", { headers: headers() });
    const body = (await res.json()) as { entries: unknown[] };
    expect(body.entries).toEqual([]);
  });
});
