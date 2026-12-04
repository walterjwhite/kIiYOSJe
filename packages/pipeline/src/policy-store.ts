/**
 * Loads Policy (`policies/*.yml`) and Effector (`effectors/*.yml`) files
 * from configDir(), with the same conventions as learnings: per-file mtime
 * cache, invalid files skipped not fatal, problems reported for the UI.
 *
 * The files are the source of truth — nothing here writes to the database.
 * Spec: .kiro/specs/policies-effectors.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Effector, Policy } from "@mind/core";
import { configDir, EffectorSchema, logger, PolicySchema } from "@mind/core";
import { parse as parseYaml } from "yaml";

export function policiesDir(): string {
  return process.env["MIND_POLICIES_DIR"] ?? join(configDir(), "policies");
}

export function effectorsDir(): string {
  return process.env["MIND_EFFECTORS_DIR"] ?? join(configDir(), "effectors");
}

export interface PolicyProblem {
  /** File path relative to its store directory. */
  id: string;
  kind: "policy" | "effector";
  reason: string;
}

export interface PolicyStore {
  /** id (filename without extension) → parsed policy. */
  policies: ReadonlyMap<string, Policy>;
  /** id → parsed effector. */
  effectors: ReadonlyMap<string, Effector>;
  problems: readonly PolicyProblem[];
}

interface CacheEntry {
  mtimeMs: number;
  size: number;
  result: { policy: Policy } | { effector: Effector } | { problem: string };
}

const cache = new Map<string, CacheEntry>();

function collectYaml(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => join(dir, name))
    .filter((file) => statSync(file).isFile());
}

function loadKind<T>(
  dir: string,
  kind: "policy" | "effector",
  schema: { safeParse: (raw: unknown) => { success: true; data: T } | { success: false } },
  pick: (data: T) => { policy: Policy } | { effector: Effector },
): { items: Map<string, Policy | Effector>; problems: PolicyProblem[] } {
  const items = new Map<string, Policy | Effector>();
  const problems: PolicyProblem[] = [];
  for (const file of collectYaml(dir)) {
    const id = file.slice(dir.length + 1).replace(/\.ya?ml$/, "");
    let content: string;
    let stat: ReturnType<typeof statSync>;
    try {
      content = readFileSync(file, "utf8");
      stat = statSync(file);
    } catch {
      continue;
    }
    // The file may have changed between listing and reading; only trust the
    // pair when the bytes we parsed match the stat we cache under. A mismatch
    // skips this round — the next load re-reads.
    if (stat.size !== Buffer.byteLength(content)) continue;
    let entry = cache.get(file);
    if (!entry || entry.mtimeMs !== stat.mtimeMs || entry.size !== stat.size) {
      let result: CacheEntry["result"];
      try {
        const parsed = schema.safeParse(parseYaml(content));
        result = parsed.success ? pick(parsed.data) : { problem: "schema validation failed" };
      } catch {
        result = { problem: "could not be read or parsed" };
      }
      entry = { mtimeMs: stat.mtimeMs, size: stat.size, result };
      cache.set(file, entry);
      if ("problem" in result) {
        logger.warn({ file, kind, reason: result.problem }, `${kind}: skipped`);
      }
    }
    if ("problem" in entry.result) {
      problems.push({ id, kind, reason: entry.result.problem });
    } else {
      const doc = "policy" in entry.result ? entry.result.policy : entry.result.effector;
      items.set(id, doc as Policy | Effector);
    }
  }
  return { items, problems };
}

/** Reads both stores fresh (parse results cached per file). */
export function loadPolicyStore(): PolicyStore {
  const pDir = policiesDir();
  const eDir = effectorsDir();
  const policies = loadKind<Policy>(pDir, "policy", PolicySchema, (policy) => ({ policy }));
  const effectors = loadKind<Effector>(eDir, "effector", EffectorSchema, (effector) => ({
    effector,
  }));
  // Drop cache entries for deleted files.
  const live = new Set([...collectYaml(pDir), ...collectYaml(eDir)]);
  for (const key of cache.keys()) if (!live.has(key)) cache.delete(key);
  return {
    policies: policies.items as Map<string, Policy>,
    effectors: effectors.items as Map<string, Effector>,
    problems: [...policies.problems, ...effectors.problems],
  };
}

let current: PolicyStore | null = null;

/** The store the running server uses; loaded lazily, refreshed on SIGHUP. */
export function getPolicyStore(): PolicyStore {
  current ??= loadPolicyStore();
  return current;
}

export function reloadPolicyStore(): PolicyStore {
  current = loadPolicyStore();
  return current;
}

// ── File write-back ─────────────────────────────────────────────────────────
// The YAML files are the source of truth (same contract as directions/): a
// PUT writes the file, then reloadPolicyStore() makes it live. The operator's
// text is written verbatim so comments and formatting survive an edit.

const STORE_ID = /^[A-Za-z0-9._-]+$/;

export function isValidStoreId(id: string): boolean {
  return STORE_ID.test(id) && !id.includes("..");
}

function dirFor(kind: "policy" | "effector"): string {
  return kind === "policy" ? policiesDir() : effectorsDir();
}

function schemaFor(kind: "policy" | "effector") {
  return kind === "policy" ? PolicySchema : EffectorSchema;
}

/** The existing file for an id (.yml preferred, .yaml accepted), else null. */
export function existingStoreFile(kind: "policy" | "effector", id: string): string | null {
  if (!isValidStoreId(id)) return null;
  const dir = dirFor(kind);
  for (const ext of [".yml", ".yaml"]) {
    const file = join(dir, id + ext);
    if (existsSync(file)) return file;
  }
  return null;
}

/** Raw YAML text of a stored document, or null when the id is unknown. */
export function readStoreYaml(kind: "policy" | "effector", id: string): string | null {
  const file = existingStoreFile(kind, id);
  if (!file) return null;
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

export type WriteStoreResult =
  | { ok: true; doc: Policy | Effector }
  | { ok: false; status: 400 | 404; reason: string };

/**
 * Validates YAML text against the kind's schema and writes it to
 * <dir>/<id>.yml (or the existing .yaml). Returns the parsed document on
 * success; the caller reloads the store to make it live.
 */
export function writeStoreDocument(
  kind: "policy" | "effector",
  id: string,
  text: string,
): WriteStoreResult {
  if (!isValidStoreId(id)) {
    return { ok: false, status: 400, reason: `invalid ${kind} id: ${id}` };
  }
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch {
    return { ok: false, status: 400, reason: "invalid YAML" };
  }
  const parsed = schemaFor(kind).safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      status: 400,
      reason: issue
        ? `${issue.path.join(".") || "document"}: ${issue.message}`
        : "schema validation failed",
    };
  }
  const dir = dirFor(kind);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = existingStoreFile(kind, id) ?? join(dir, id + ".yml");
  writeFileSync(file, text);
  return { ok: true, doc: parsed.data as Policy | Effector };
}
