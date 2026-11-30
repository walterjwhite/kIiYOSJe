#!/usr/bin/env node
/**
 * `mind` launcher.
 *
 * npm links a workspace bin only when its target exists at install time, and
 * `dist/` is produced by a later build — so the bin points here, a committed
 * file, and the CLI is built on first use.
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(pkg, "dist", "index.js");

if (!existsSync(dist)) {
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";
  const built = spawnSync(npx, ["tsc", "--build", pkg], { stdio: "inherit" });
  if (built.status !== 0 || !existsSync(dist)) {
    console.error("mind: could not build the CLI — run `npm run typecheck` and try again.");
    process.exit(built.status || 1);
  }
}

await import(dist);
