/**
 * The demo's own directories.
 *
 * `demo:seed`, `mind demo`, and `demo:serve` isolate the demo from the
 * operator's real install: its database, model config, API token, and every
 * other file the server writes under the data dir (status.json, snapshots,
 * backups) live under `<data dir>/demo/` — set via MIND_DATA_DIR — with the
 * config files under `<data dir>/demo/config/` — set via MIND_CONFIG_DIR.
 *
 * On first run after the move, state written by earlier versions is carried
 * over: `demo.db`, `demo-ai.yml`, and `demo-config/` are renamed or copied
 * into the new layout so an existing demo (and any provider edits in the
 * demo ai.yml) survives.
 *
 * Every MIND_* var set here keeps the same override contract as
 * MIND_DB_PATH and MIND_DIRECTIONS_DIR: an operator-provided value always
 * wins.
 */

import { chmodSync, copyFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dataDir } from "@mind/core";

const __dirname = dirname(fileURLToPath(import.meta.url));
// packages/demo-data/dist -> workspace root -> demo/ai.yml
const DEMO_DIR = join(__dirname, "..", "..", "..", "demo");

/** The demo ai.yml templates, by MIND_DEMO_AI value. ollama is the default. */
export const DEMO_AI_TEMPLATES = {
  ollama: "ai.yml",
  cerebras: "ai.cerebras.yml",
} as const;
export type DemoAiChoice = keyof typeof DEMO_AI_TEMPLATES;

/**
 * Resolves MIND_DEMO_AI to a template. Unset means the default (local Ollama)
 * and `explicit` is false; an unknown value is an error rather than a silent
 * fallback to a different provider than the one asked for.
 */
export function demoAiChoice(value: string | undefined = process.env["MIND_DEMO_AI"]): {
  choice: DemoAiChoice;
  template: string;
  explicit: boolean;
} {
  const wanted = value?.trim().toLowerCase();
  if (!wanted) return { choice: "ollama", template: join(DEMO_DIR, "ai.yml"), explicit: false };
  if (!(wanted in DEMO_AI_TEMPLATES)) {
    throw new Error(
      `MIND_DEMO_AI=${value} is not a demo provider; choose ${Object.keys(DEMO_AI_TEMPLATES).join(" or ")}`,
    );
  }
  const choice = wanted as DemoAiChoice;
  return { choice, template: join(DEMO_DIR, DEMO_AI_TEMPLATES[choice]), explicit: true };
}

let dataDirApplied = false;

/**
 * Points MIND_DATA_DIR at `<data dir>/demo` unless it already names a demo
 * dir, so status.json, snapshots/, backups/, and the database never mix with
 * the real ones. Returns the effective data dir. Idempotent per process.
 */
export function useDemoDataDir(): string {
  if (dataDirApplied) return dataDir();

  const base = dataDir();
  const dir = basename(base) === "demo" ? base : join(base, "demo");
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  // Carry over a demo.db seeded before the demo got its own data dir. The
  // SQLite WAL sidecars move with it — frames committed but not yet
  // checkpointed live only in demo.db-wal, and leaving it behind orphans
  // them (or worse, pairs a stale WAL with a different database file).
  const legacyDb = join(base, "demo.db");
  if (dir !== base && !existsSync(join(dir, "demo.db")) && existsSync(legacyDb)) {
    for (const suffix of ["", "-wal", "-shm"]) {
      const from = `${legacyDb}${suffix}`;
      if (existsSync(from)) renameSync(from, `${join(dir, "demo.db")}${suffix}`);
    }
  }

  process.env["MIND_DATA_DIR"] = dir;
  // Activity files are notes, so activityDir() keeps them outside dataDir()
  // (`~/.data/mind/activity` by default). Untouched, the demo's nightly
  // sections would land in the operator's real activity notes.
  process.env["MIND_ACTIVITY_DIR"] ??= join(dir, "activity");
  dataDirApplied = true;
  return dir;
}

/** The demo's config dir — its own token, ai.yml, sensitive.yml, and settings. */
export function demoConfigDir(): string {
  return join(dataDir(), "config");
}

/** Where the demo's ai.yml lives. */
export function demoAiConfigPath(): string {
  return join(demoConfigDir(), "ai.yml");
}

/**
 * Points MIND_CONFIG_DIR at the demo config dir unless the operator already
 * chose one, carrying over a `demo-config/` dir written by earlier versions.
 */
export function useDemoConfigDir(): string {
  useDemoDataDir();

  const chosen = process.env["MIND_CONFIG_DIR"];
  if (chosen) return chosen;

  const dir = demoConfigDir();
  const legacy = join(dirname(dataDir()), "demo-config");
  if (!existsSync(dir) && existsSync(legacy)) renameSync(legacy, dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  process.env["MIND_CONFIG_DIR"] = dir;
  return dir;
}

/**
 * Points MIND_AI_CONFIG at the demo ai.yml unless the operator already chose
 * one, seeding it from the checked-in template demo/ai.yml (local Ollama) or
 * carrying over a `demo-ai.yml` written by earlier versions. Returns the
 * effective path.
 *
 * MIND_DEMO_AI=cerebras selects demo/ai.cerebras.yml instead. Because that is
 * an explicit request, it replaces an existing demo ai.yml; without it, an
 * existing demo ai.yml (and any edits made to it) is left alone.
 */
export function useDemoAiConfig(): string {
  useDemoConfigDir();

  const chosen = process.env["MIND_AI_CONFIG"];
  if (chosen) return chosen;

  const target = demoAiConfigPath();
  const { template, explicit } = demoAiChoice();
  if (explicit) {
    copyFileSync(template, target);
  } else if (!existsSync(target)) {
    const legacy = join(dirname(dataDir()), "demo-ai.yml");
    copyFileSync(existsSync(legacy) ? legacy : template, target);
  }
  // It may hold an API key (a demo switched to a cloud provider), and
  // assertSecretFilesPrivate refuses group/other-readable secret files.
  chmodSync(target, 0o600);
  process.env["MIND_AI_CONFIG"] = target;
  return target;
}

/**
 * Applies the demo's full isolation — data dir, config dir, and ai.yml — in
 * dependency order. Every demo entry point should call this before resolving
 * demo paths or checking whether a provider is configured.
 */
export function useDemoIsolation(): string {
  useDemoDataDir();
  useDemoConfigDir();
  return useDemoAiConfig();
}
