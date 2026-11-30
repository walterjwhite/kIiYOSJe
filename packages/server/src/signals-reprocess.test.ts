import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { directions, events, signals } from "@mind/core";
import { AdapterRegistry } from "@mind/pipeline";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import * as auth from "./auth.js";

process.env["MIND_TEST_TOKEN"] = "test-token";
process.env["MIND_CONFIG_DIR"] = mkdtempSync(join(tmpdir(), "mind-reprocess-config-"));
process.env["MIND_DATA_DIR"] = mkdtempSync(join(tmpdir(), "mind-reprocess-data-"));

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);
const DAY = 86_400_000;

function setup() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  db.insert(directions)
    .values([
      {
        id: "system/catch-all",
        name: "catch-all",
        scopeKind: "topic",
        scopeValue: "",
        posture: "escalate",
        standard: "x",
        autonomy: "observe",
        confidenceMin: 0,
        enabled: true,
        version: 1,
      },
      {
        id: "work/boss",
        name: "boss",
        scopeKind: "person",
        scopeValue: "boss@example.com",
        posture: "draft",
        standard: "x",
        autonomy: "draft",
        confidenceMin: 0.5,
        enabled: true,
        version: 1,
      },
    ])
    .run();
  const app = buildApp(db, new AdapterRegistry());
  const call = (path: string, init?: RequestInit) =>
    app.request(path, {
      ...init,
      headers: { Authorization: `Bearer ${auth.getToken()}`, ...init?.headers },
    });
  let n = 0;
  const add = (over: Partial<typeof signals.$inferInsert>) => {
    const id = `s${++n}`;
    db.insert(signals)
      .values({
        id,
        adapter: "gmail",
        externalId: id,
        sender: "a@example.com",
        recipients: "[]",
        kind: "email",
        body: "hi",
        receivedAt: new Date(Date.now() - DAY).toISOString(),
        disposition: "absorbed",
        directionId: "system/catch-all",
        dedupeKey: id,
        ...over,
      })
      .run();
    return id;
  };
  return { db, call, add };
}

interface Plan {
  candidates: number;
  changed: number;
  unchanged: number;
  redecided: number;
  applied: boolean;
  moves: { signalId: string; from: string | null; to: string }[];
}

describe("POST /signals/reprocess", () => {
  it("dry-runs by default: reports the moves and writes nothing", async () => {
    const { db, call, add } = setup();
    const stale = add({ sender: "boss@example.com" });
    const fresh = add({ sender: "a@example.com" });

    const res = await call("/signals/reprocess", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const plan = (await res.json()) as Plan;
    expect(plan.applied).toBe(false);
    expect(plan.moves).toEqual([{ signalId: stale, from: "system/catch-all", to: "work/boss" }]);
    expect(plan.candidates).toBe(2);

    // Nothing written.
    const row = db.select().from(signals).where(eq(signals.id, stale)).get();
    expect(row?.directionId).toBe("system/catch-all");
    expect(row?.disposition).toBe("absorbed");
    expect(db.select().from(events).all()).toHaveLength(0);
    void fresh;
  });

  it("applies moves: direction updated, disposition reset to new, deferral scheduled", async () => {
    const { db, call, add } = setup();
    const stale = add({ sender: "boss@example.com" });

    const res = await call("/signals/reprocess", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ apply: true }),
    });
    expect(res.status).toBe(200);
    const plan = (await res.json()) as Plan;
    expect(plan.applied).toBe(true);
    expect(plan.changed).toBe(1);

    const row = db.select().from(signals).where(eq(signals.id, stale)).get();
    expect(row?.directionId).toBe("work/boss");
    // "new" + a signal.deferred event is what retryDeferred picks up to
    // recompute classify/decide honestly under the new Direction.
    expect(row?.disposition).toBe("new");

    const deferred = db.select().from(events).where(eq(events.kind, "signal.deferred")).all();
    expect(deferred).toHaveLength(1);
    expect(JSON.parse(deferred[0]!.payload)).toMatchObject({
      signalId: stale,
      reason: "direction changed",
    });
  });

  it("re-decides unchanged matches only with all: true", async () => {
    const { db, call, add } = setup();
    const same = add({ sender: "boss@example.com", directionId: "work/boss" });

    const dry = (await (
      await call("/signals/reprocess", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ directionId: "work/boss" }),
      })
    ).json()) as Plan;
    expect(dry.changed).toBe(0);
    expect(dry.unchanged).toBe(1);

    const applied = (await (
      await call("/signals/reprocess", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ directionId: "work/boss", all: true, apply: true }),
      })
    ).json()) as Plan;
    // The match did not change, so `changed` stays 0; `all` re-decides it anyway.
    expect(applied.changed).toBe(0);
    expect(applied.redecided).toBe(1);
    expect(applied.moves).toEqual([{ signalId: same, from: "work/boss", to: "work/boss" }]);
    const row = db.select().from(signals).where(eq(signals.id, same)).get();
    expect(row?.disposition).toBe("new");
  });

  it("honours since and skips signals already awaiting a retry", async () => {
    const { db, call, add } = setup();
    const old = add({
      sender: "boss@example.com",
      receivedAt: new Date(Date.now() - 30 * DAY).toISOString(),
    });
    const pending = add({ sender: "boss@example.com", disposition: "new" });
    const since = new Date(Date.now() - 7 * DAY).toISOString();

    const res = await call("/signals/reprocess", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ since, apply: true }),
    });
    const plan = (await res.json()) as Plan;
    // `old` is outside the window; `pending` is already "new" and will be
    // retried anyway, so neither is re-marked.
    expect(plan.candidates).toBe(0);
    expect(plan.moves).toHaveLength(0);
    const row = db.select().from(signals).where(eq(signals.id, old)).get();
    expect(row?.directionId).toBe("system/catch-all");
    void pending;
  });
});
