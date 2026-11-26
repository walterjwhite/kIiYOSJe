import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "@mind/core";
import { directions, pause, pausedFlagPath, resume } from "@mind/core";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { approvalGates, autoSendGates, type GateName } from "./send-gates.js";

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "core",
  "migrations",
);

function openTestDb() {
  const sqlite = new Database(":memory:");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  db.insert(directions)
    .values({
      id: "d1",
      name: "d1",
      scopeKind: "topic",
      scopeValue: "x",
      posture: "absorb",
      standard: "Reply.",
      autonomy: "send",
      confidenceMin: 0.5,
    })
    .run();
  return db;
}

const saved: Record<string, string | undefined> = {};
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mind-gates-"));
  for (const k of ["MIND_CONFIG_DIR", "MIND_SEND_ENABLED"]) saved[k] = process.env[k];
  process.env["MIND_CONFIG_DIR"] = dir;
  process.env["MIND_SEND_ENABLED"] = "true";
});
afterEach(() => {
  if (existsSync(pausedFlagPath())) resume();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(dir, { recursive: true, force: true });
});

const open = (db: ReturnType<typeof openTestDb>) =>
  autoSendGates({ db, directionId: "d1", adapterCanSend: true, body: "Hello." });

describe("autoSendGates: every gate open sends, any one closed blocks", () => {
  it("allows a send when all five gates are open, and names them all", () => {
    const g = open(openTestDb());
    expect(g.allowed).toBe(true);
    expect(g.blockedBy).toEqual([]);
    expect(Object.keys(g.gates).sort()).toEqual(
      ["adapterCanSend", "autonomySend", "nonEmpty", "notPaused", "sendEnabled"].sort(),
    );
  });

  // The one-gate-off matrix: each case closes exactly one gate.
  const cases: Array<[GateName, (db: ReturnType<typeof openTestDb>) => ReturnType<typeof open>]> = [
    [
      "adapterCanSend",
      (db) => autoSendGates({ db, directionId: "d1", adapterCanSend: false, body: "Hi" }),
    ],
    [
      "autonomySend",
      (db) => {
        db.update(directions).set({ autonomy: "draft" }).where(eq(directions.id, "d1")).run();
        return open(db);
      },
    ],
    [
      "sendEnabled",
      (db) => {
        process.env["MIND_SEND_ENABLED"] = "false";
        return open(db);
      },
    ],
    [
      "notPaused",
      (db) => {
        pause();
        return open(db);
      },
    ],
    [
      "nonEmpty",
      (db) => autoSendGates({ db, directionId: "d1", adapterCanSend: true, body: "  \n" }),
    ],
  ];
  for (const [gate, close] of cases) {
    it(`blocks with only ${gate} closed, and names it`, () => {
      const g = close(openTestDb());
      expect(g.allowed).toBe(false);
      expect(g.blockedBy).toEqual([gate]);
    });
  }

  it("treats a disabled Direction, or none, as autonomySend closed", () => {
    const db = openTestDb();
    db.update(directions).set({ enabled: false }).where(eq(directions.id, "d1")).run();
    expect(open(db).blockedBy).toEqual(["autonomySend"]);
    expect(
      autoSendGates({ db, directionId: null, adapterCanSend: true, body: "x" }).blockedBy,
    ).toEqual(["autonomySend"]);
  });

  it("reads the Settings switch when the environment does not decide", () => {
    delete process.env["MIND_SEND_ENABLED"];
    const db = openTestDb();
    expect(open(db).blockedBy).toEqual(["sendEnabled"]);
    writeFileSync(join(dir, "sending.yml"), "sendEnabled: true\n");
    expect(open(db).allowed).toBe(true);
  });
});

describe("approvalGates: a human approval needs no autonomy or Sending switch", () => {
  it("allows an approval with sending switched off and a Direction at draft", () => {
    process.env["MIND_SEND_ENABLED"] = "false";
    expect(approvalGates({ adapterCanSend: true, body: "Hi" })).toMatchObject({ allowed: true });
  });

  it("still blocks on pause, an adapter that cannot send, and an empty draft", () => {
    pause();
    expect(approvalGates({ adapterCanSend: false, body: "" }).blockedBy).toEqual([
      "adapterCanSend",
      "notPaused",
      "nonEmpty",
    ]);
  });
});
