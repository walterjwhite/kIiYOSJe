/**
 * The demo's own ai.yml.
 *
 * `demo:seed` and `demo:serve` point MIND_AI_CONFIG at <data dir>/demo-ai.yml,
 * seeded once from the checked-in template demo/ai.yml (local Ollama). The
 * copy lives in the data dir, not the repo, so the server can write it
 * (provider changes from the extension) without dirtying the checkout, and
 * operator edits to the demo copy persist between runs.
 *
 * MIND_AI_CONFIG set by the operator always wins — same override contract as
 * MIND_DB_PATH and MIND_DIRECTIONS_DIR.
 */

import { chmodSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dataDir } from "@mind/core";

const __dirname = dirname(fileURLToPath(import.meta.url));
// packages/demo-data/dist -> workspace root -> demo/ai.yml
const TEMPLATE = join(__dirname, "..", "..", "..", "demo", "ai.yml");

/** Where the demo's ai.yml lives. */
export function demoAiConfigPath(): string {
  return join(dataDir(), "demo-ai.yml");
}

/** Where the demo's config dir lives — its own token, sensitive.yml, and settings files. */
export function demoConfigDir(): string {
  return join(dataDir(), "demo-config");
}

/**
 * Points MIND_CONFIG_DIR at the demo config dir unless the operator already
 * chose one, so the demo never reads the real token, sensitive.yml, or
 * credentials.yml — and the server creates a demo-local API token there.
 */
export function useDemoConfigDir(): string {
  const chosen = process.env["MIND_CONFIG_DIR"];
  if (chosen) return chosen;

  const dir = demoConfigDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  process.env["MIND_CONFIG_DIR"] = dir;
  return dir;
}

/**
 * Points MIND_AI_CONFIG at the demo ai.yml unless the operator already chose
 * one, copying the template on first use. Returns the effective path.
 */
export function useDemoAiConfig(): string {
  // Config isolation comes first: everything else the demo reads or writes
  // under the config dir (token, sensitive.yml, settings) lands in the demo
  // copy, never the operator's.
  useDemoConfigDir();

  const chosen = process.env["MIND_AI_CONFIG"];
  if (chosen) return chosen;

  const target = demoAiConfigPath();
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  if (!existsSync(target)) {
    copyFileSync(TEMPLATE, target);
  }
  // It may hold an API key (a demo switched to a cloud provider), and
  // assertSecretFilesPrivate refuses group/other-readable secret files.
  chmodSync(target, 0o600);
  process.env["MIND_AI_CONFIG"] = target;
  return target;
}
