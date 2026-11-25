import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { actions } from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-edit-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-edit-data-"));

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

const edit = (app: ReturnType<typeof appAndDb>["app"], body: string) =>
  app.request("/actions/a1", {
    method: "PATCH",
    headers: headers(),
    body: JSON.stringify({ body }),
  });

describe("PATCH /actions/:id keeps what mind originally drafted", () => {
  it("stores the first draft once, however many times it is edited", async () => {
    const { db, app } = appAndDb();
    db.insert(actions)
      .values({
        id: "a1",
        kind: "reply",
        payload: JSON.stringify({ to: ["x@example.com"], body: "Original draft." }),
        status: "proposed",
        adapter: "test",
      })
      .run();

    expect((await edit(app, "First edit.")).status).toBe(200);
    expect((await edit(app, "Second edit.")).status).toBe(200);

    const row = db.select().from(actions).where(eq(actions.id, "a1")).get();
    expect(row?.originalBody).toBe("Original draft.");
    expect(JSON.parse(row?.payload ?? "{}").body).toBe("Second edit.");
  });

  it("keeps the original out of the payload that is sent", async () => {
    const { db, app } = appAndDb();
    db.insert(actions)
      .values({
        id: "a1",
        kind: "reply",
        payload: JSON.stringify({ to: ["x@example.com"], body: "Original draft." }),
        status: "proposed",
        adapter: "test",
      })
      .run();
    await edit(app, "Edited.");
    const row = db.select().from(actions).where(eq(actions.id, "a1")).get();
    expect(row?.payload).not.toContain("Original draft.");
  });
});
