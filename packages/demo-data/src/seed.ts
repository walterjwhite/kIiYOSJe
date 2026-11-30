/**
 * Demo database lifecycle.
 *
 * The demo always writes to its own SQLite file, never the real mind.db, so
 * running or resetting the demo can never touch real signals, thoughts, or
 * directions. The file lives at $MIND_DATA_DIR/demo/demo.db once demo
 * isolation is applied (see demo-config.ts), or at $MIND_DB_PATH when that is
 * set — but only ever under the name demo.db, which is also the
 * marker the server uses to refuse live adapters.
 */

import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "@mind/core";
import { dataDir, openDb } from "@mind/core";
import { ensureFallbackDirection, holdModelCallEventLoop } from "@mind/pipeline";
import type { AdoptionResult } from "./adoption.js";
import { replayAdoption } from "./adoption.js";
import { useDemoIsolation } from "./demo-config.js";
import { devsecopsScenario } from "./personas/devsecops.js";
import { engineerScenario } from "./personas/engineer.js";
import { managerScenario } from "./personas/manager.js";
import { pmScenario } from "./personas/pm.js";
import type { ReplayResult } from "./replay.js";
import { replayPersona } from "./replay.js";
import type { DemoSignal, PersonaScenario } from "./types.js";

export const ALL_PERSONAS: PersonaScenario[] = [
  engineerScenario,
  pmScenario,
  devsecopsScenario,
  managerScenario,
];

/** Flattens a scenario into the same persona shape the monorepo exposes. */
export function personaSignals(scenario: PersonaScenario): DemoSignal[] {
  return scenario.signals.map(({ atHour, signal }) => ({
    adapter: signal.adapter,
    externalId: signal.externalId,
    sender: signal.sender,
    ...(signal.threadId ? { threadId: signal.threadId } : {}),
    kind: signal.kind,
    body: signal.body,
    minutesAgo: Math.round(atHour * 60),
  }));
}

export const demoPersonas: Record<string, DemoSignal[]> = Object.fromEntries(
  ALL_PERSONAS.map((scenario) => [scenario.id, personaSignals(scenario)]),
);

export function demoDbPath(): string {
  return process.env["MIND_DB_PATH"] ?? join(dataDir(), "demo.db");
}

/**
 * The demo.db filename is a safety marker: the server refuses live adapters
 * for it, and demo commands must never delete or seed any other file (an
 * MIND_DB_PATH pointing at mind.db would be catastrophic). Enforce it here so
 * every demo command fails loudly instead of diverging from demo:serve.
 */
export function assertDemoDbPath(path: string): void {
  if (!/(^|[\\/])demo\.db$/.test(path)) {
    throw new Error(
      `refusing to use ${path}: the demo database must be named demo.db ` +
        `(unset MIND_DB_PATH or point it at a demo.db file)`,
    );
  }
}

/** Deletes the demo database and its WAL/SHM sidecar files, if present. */
export function resetDemoDb(): void {
  const base = demoDbPath();
  assertDemoDbPath(base);
  for (const suffix of ["", "-wal", "-shm"]) {
    const p = base + suffix;
    if (existsSync(p)) rmSync(p);
  }
}

/**
 * Opens the demo database (creating and migrating it if needed) and seeds
 * every persona scenario into it. Idempotent at the database level via the
 * pipeline's normal dedupe — but for a clean demo, call resetDemoDb() first.
 */
export async function seedDemo(
  directionsRoot: string,
  personas: PersonaScenario[] = ALL_PERSONAS,
  options: { adoption?: boolean } = {},
): Promise<{ db: Db; results: ReplayResult[]; adoption: AdoptionResult | null }> {
  // Isolate before resolving demoDbPath(): the demo's data dir must be in
  // place so the database, backups, and status.json stay out of the real
  // data dir.
  useDemoIsolation();

  const path = demoDbPath();
  assertDemoDbPath(path);
  const db = openDb(path);
  ensureFallbackDirection(db);

  // The demo must not read the operator's real learnings: classify()/draft()
  // would inject them into demo prompts. directionsRoot is <root>/directions,
  // so the demo learnings live beside it at <root>/learnings/demo.
  process.env["MIND_LEARNINGS_DIR"] ??= join(directionsRoot, "..", "learnings", "demo");

  // Every ingest() queues real model calls; once they start waiting on the
  // per-minute window or a provider pause, the queue's unref'd wait timer is
  // the only pending handle and Node exits 13 mid-seed. Hold the loop for
  // the run (same fix as the eval CLI, via the shared queue).
  const releaseEventLoop = holdModelCallEventLoop();
  const results: ReplayResult[] = [];
  let adoption: AdoptionResult | null = null;
  try {
    // Earlier weeks first, while the Directions are adopted a batch at a time,
    // so Analytics has a before and an after. `adoption: false` skips them
    // (they roughly triple the number of model calls); so does
    // MIND_DEMO_ADOPTION=0, for callers that cannot pass the option.
    const wantAdoption = options.adoption ?? process.env["MIND_DEMO_ADOPTION"] !== "0";
    if (wantAdoption) {
      adoption = await replayAdoption(db, personas, directionsRoot);
    }
    for (const persona of personas) {
      const result = await replayPersona(db, persona, directionsRoot);
      results.push(result);
    }
  } finally {
    releaseEventLoop();
  }

  return { db, results, adoption };
}
