#!/usr/bin/env node
//
// demo-serve — start the server against the demo database.
//
// Points the server at demo.db (a name the server treats as "no live
// adapters"), long retention, the demo directions, and an empty demo
// learnings dir, so nothing real is read or written. MIND_PORT overrides the
// default 8787 when it is already taken.

import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

process.env.MIND_DB_PATH =
  process.env.MIND_DB_PATH ??
  join(process.env.MIND_DATA_DIR ?? join(homedir(), ".data", "kIiYOSJe", "mind"), "demo.db");
process.env.MIND_RETENTION_DAYS = "36500";
process.env.MIND_ADAPTERS = "none";
process.env.MIND_DIRECTIONS_DIR = process.env.MIND_DIRECTIONS_DIR ?? resolve("directions/demo");
process.env.MIND_LEARNINGS_DIR = process.env.MIND_LEARNINGS_DIR ?? resolve("learnings/demo");

const child = spawn("npm", ["run", "dev", "--workspace=packages/server"], {
  stdio: "inherit",
  env: process.env,
});
child.on("exit", (code) => process.exit(code ?? 1));
