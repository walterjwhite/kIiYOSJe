#!/usr/bin/env node

//
// demo-serve — start the server against the demo database.
//
// Points the server at demo.db (a name the server treats as "no live
// adapters"), long retention, the demo directions, an empty demo learnings
// dir, the demo ai.yml (local Ollama), and a demo config dir — so nothing
// real is read or written. MIND_PORT overrides the default 8787 when it is
// already taken; MIND_AI_CONFIG, MIND_CONFIG_DIR, MIND_DATA_DIR and the
// other MIND_* vars override the demo defaults the same way they do
// everywhere else.

import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = process.env.MIND_DATA_DIR ?? join(homedir(), ".data", "kIiYOSJe", "mind");

process.env.MIND_DB_PATH = process.env.MIND_DB_PATH ?? join(DATA_DIR, "demo.db");
process.env.MIND_RETENTION_DAYS = "36500";
process.env.MIND_ADAPTERS = "none";
process.env.MIND_DIRECTIONS_DIR = process.env.MIND_DIRECTIONS_DIR ?? resolve("directions/demo");
process.env.MIND_LEARNINGS_DIR = process.env.MIND_LEARNINGS_DIR ?? resolve("learnings/demo");

// The demo gets its own config dir too, so it never reads the operator's
// token, sensitive.yml, credentials.yml, or settings — the server creates a
// demo-local API token on first start.
process.env.MIND_CONFIG_DIR = process.env.MIND_CONFIG_DIR ?? join(DATA_DIR, "demo-config");

// The demo runs on its own ai.yml — local Ollama by default — copied from
// demo/ai.yml into the data dir on first use, so provider changes made from
// the extension land outside the repo. An explicit MIND_AI_CONFIG wins.
if (!process.env.MIND_AI_CONFIG) {
  const target = join(DATA_DIR, "demo-ai.yml");
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  if (!existsSync(target)) copyFileSync(join(ROOT, "demo", "ai.yml"), target);
  // It may hold an API key; the server refuses group/other-readable secret files.
  chmodSync(target, 0o600);
  process.env.MIND_AI_CONFIG = target;
}

const child = spawn("npm", ["run", "dev", "--workspace=packages/server"], {
  stdio: "inherit",
  env: process.env,
});
child.on("exit", (code) => process.exit(code ?? 1));
