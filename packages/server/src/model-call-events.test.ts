import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { describe, expect, it } from "vitest";
import { recordModelCalls, toEventRow } from "./model-call-events.js";

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

describe("recordModelCalls", () => {
  it("writes one event when a call is asked for and one when it ends", () => {
    const sqlite = new Database(":memory:");
    const db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder: MIGRATIONS_DIR });
    const base = {
      callId: "c1",
      operation: "classify" as const,
      provider: "ollama",
      model: "qwen3:4b-instruct",
      transport: "http" as const,
      priority: "background" as const,
      signalId: "sig-1",
    };
    const stop = recordModelCalls(db, (listener) => {
      listener({ phase: "started", ...base });
      listener({
        phase: "finished",
        ...base,
        durationMs: 1200,
        ok: false,
        errorType: "AI_APICallError",
        statusCode: 429,
      });
      return () => {};
    });
    stop();
    const rows = db.select().from(schema.events).all();
    expect(rows.map((r) => r.kind)).toEqual(["ai.call.started", "ai.call.finished"]);
    expect(JSON.parse(rows[1]?.payload ?? "{}")).toEqual({
      callId: "c1",
      operation: "classify",
      provider: "ollama",
      model: "qwen3:4b-instruct",
      transport: "http",
      priority: "background",
      signalId: "sig-1",
      durationMs: 1200,
      ok: false,
      errorType: "AI_APICallError",
      statusCode: 429,
    });
  });

  it("keeps only the known, log-safe fields", () => {
    const row = toEventRow({
      phase: "started",
      callId: "c2",
      operation: "draft",
      provider: "groq",
      model: "m",
      transport: "http",
      priority: "interactive",
      ...({ prompt: "never stored" } as object),
    } as Parameters<typeof toEventRow>[0]);
    expect(row.payload).not.toContain("never stored");
    expect(row.kind).toBe("ai.call.started");
  });
});
