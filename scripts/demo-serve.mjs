#!/usr/bin/env node

//
// demo-serve — start the server against the demo database.
//
// Points the server at <data dir>/demo/ — its own data dir (demo.db, status,
// snapshots, backups), activity files, config dir (token, ai.yml, settings),
// demo directions, an empty demo learnings dir, and the demo ai.yml (local
// Ollama) — so nothing real is read or written. MIND_PORT overrides the
// default 8787 when it is already taken; MIND_AI_CONFIG, MIND_CONFIG_DIR,
// MIND_DATA_DIR, MIND_ACTIVITY_DIR, and the other MIND_* vars override the
// demo defaults the same way they do everywhere else.

import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BASE_DATA_DIR = process.env.MIND_DATA_DIR ?? join(homedir(), ".data", "kIiYOSJe", "mind");
const DATA_DIR = basename(BASE_DATA_DIR) === "demo" ? BASE_DATA_DIR : join(BASE_DATA_DIR, "demo");

process.env.MIND_DATA_DIR = DATA_DIR;
process.env.MIND_DB_PATH = process.env.MIND_DB_PATH ?? join(DATA_DIR, "demo.db");
process.env.MIND_RETENTION_DAYS = "36500";
process.env.MIND_ADAPTERS = "none";
process.env.MIND_DIRECTIONS_DIR = process.env.MIND_DIRECTIONS_DIR ?? resolve("directions/demo");
process.env.MIND_LEARNINGS_DIR = process.env.MIND_LEARNINGS_DIR ?? resolve("learnings/demo");
process.env.MIND_POLICIES_DIR = process.env.MIND_POLICIES_DIR ?? resolve("policies/demo");
process.env.MIND_EFFECTORS_DIR = process.env.MIND_EFFECTORS_DIR ?? resolve("effectors/demo");
process.env.MIND_CONFIG_DIR = process.env.MIND_CONFIG_DIR ?? join(DATA_DIR, "config");
// Activity files are notes and normally sit outside the data dir
// (~/.data/mind/activity); the demo's belong in its own data dir, or the
// server writes nightly sections into the operator's real notes.
process.env.MIND_ACTIVITY_DIR = process.env.MIND_ACTIVITY_DIR ?? join(DATA_DIR, "activity");

// One-time carry-over for state written before the demo got its own data
// dir: demo.db, demo-ai.yml, and demo-config/ move into the new layout.
const moved = (from, to) => {
  if (existsSync(from) && !existsSync(to)) renameSync(from, to);
};
const legacyDb = join(BASE_DATA_DIR, "demo.db");
if (
  process.env.MIND_DB_PATH === join(DATA_DIR, "demo.db") &&
  existsSync(legacyDb) &&
  !existsSync(process.env.MIND_DB_PATH)
) {
  // The SQLite WAL sidecars move with the database — frames committed but
  // not yet checkpointed live only in demo.db-wal. They move only together
  // with their demo.db: an orphaned WAL paired with a different database
  // file is how the last carry-over corrupted the demo database.
  for (const suffix of ["", "-wal", "-shm"]) {
    moved(join(BASE_DATA_DIR, `demo.db${suffix}`), `${process.env.MIND_DB_PATH}${suffix}`);
  }
}
const AI_CONFIG = process.env.MIND_AI_CONFIG ?? join(process.env.MIND_CONFIG_DIR, "ai.yml");
if (process.env.MIND_CONFIG_DIR === join(DATA_DIR, "config")) {
  moved(join(BASE_DATA_DIR, "demo-config"), process.env.MIND_CONFIG_DIR);
}
if (!process.env.MIND_AI_CONFIG) {
  moved(join(BASE_DATA_DIR, "demo-ai.yml"), AI_CONFIG);
}

// The demo runs on its own ai.yml — local Ollama by default — inside the
// demo config dir on first use, so provider changes made from the extension
// land outside the repo. An explicit MIND_AI_CONFIG wins.
mkdirSync(dirname(AI_CONFIG), { recursive: true, mode: 0o700 });
// MIND_DEMO_AI=cerebras picks demo/ai.cerebras.yml (an explicit choice, so it replaces
// the demo copy); otherwise the demo copy is created once from demo/ai.yml.
const DEMO_AI_TEMPLATES = { ollama: "ai.yml", cerebras: "ai.cerebras.yml" };
const demoAi = (process.env.MIND_DEMO_AI ?? "").trim().toLowerCase();
if (demoAi && !(demoAi in DEMO_AI_TEMPLATES)) {
  console.error(
    `MIND_DEMO_AI=${process.env.MIND_DEMO_AI} is not a demo provider; choose ${Object.keys(DEMO_AI_TEMPLATES).join(" or ")}`,
  );
  process.exit(1);
}
if (demoAi || !existsSync(AI_CONFIG)) {
  copyFileSync(join(ROOT, "demo", DEMO_AI_TEMPLATES[demoAi || "ollama"]), AI_CONFIG);
}
// It may hold an API key; the server refuses group/other-readable secret files.
chmodSync(AI_CONFIG, 0o600);
process.env.MIND_AI_CONFIG = AI_CONFIG;

// First run: open on the committed snapshot instead of an empty database, so
// the demo is ready in seconds without a model. An existing demo.db is never
// replaced; MIND_DEMO_NO_SNAPSHOT=1 skips this (then `npm run demo:seed`).
const SNAPSHOT_MODULE = join(ROOT, "packages", "demo-data", "dist", "snapshot.js");
if (
  process.env.MIND_DEMO_NO_SNAPSHOT !== "1" &&
  basename(process.env.MIND_DB_PATH) === "demo.db" &&
  existsSync(SNAPSHOT_MODULE)
) {
  const { restoreSnapshot } = await import(pathToFileURL(SNAPSHOT_MODULE).href);
  const restored = restoreSnapshot(process.env.MIND_DB_PATH);
  if (restored.restored) {
    console.log(
      `demo: restored the snapshot taken ${restored.meta.createdAt} ` +
        `(${restored.meta.signals} signals${restored.meta.model ? `, ${restored.meta.model}` : ""})`,
    );
  } else if (restored.reason === "no-snapshot" && !existsSync(process.env.MIND_DB_PATH)) {
    console.log("demo: no snapshot found, starting empty; run `npm run demo:seed` to populate it");
  }
}

const child = spawn("npm", ["run", "dev", "--workspace=packages/server"], {
  stdio: "inherit",
  env: process.env,
});
child.on("exit", (code) => process.exit(code ?? 1));
