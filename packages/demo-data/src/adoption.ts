/**
 * Adoption timeline — the half that touches the database.
 *
 * Replays each persona's historical traffic over several earlier weeks while
 * its Directions are adopted in batches (see adoption-plan.ts), so Analytics
 * has a coverage curve to draw instead of a single week. Every signal goes
 * through the real ingest() and a real model, exactly as in replay.ts; the
 * only things this file sets by hand are *when* things are dated:
 *
 *   - a Direction's createdAt is its adoption week, which is what the
 *     coverage curve counts "Directions in force" from;
 *   - a replayed signal's Thought and Actions are dated to the signal, and the
 *     Thought is closed — three-week-old Thoughts would otherwise bury the
 *     Queue the demo is supposed to open on.
 *
 * It decides no outcome. If more Directions do not raise the absorb rate with
 * the model you seeded with, the curve will show that.
 */

import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Adapter, Db, NewSignal } from "@mind/core";
import { actions, directions, signals, thoughts } from "@mind/core";
import { AdapterRegistry, ingest, loadDirections } from "@mind/pipeline";
import { and, eq, inArray } from "drizzle-orm";
import {
  ADOPTION_STAGES,
  STAGE_SIGNAL_CAP,
  directionsInStage,
  orderDirectionFiles,
  stageAnchor,
  stageId,
  stageSignalTime,
} from "./adoption-plan.js";
import { DemoEmailAdapter, resolveHistoricalActions } from "./replay.js";
import type { PersonaScenario, ScenarioSignal } from "./types.js";

export interface AdoptionStageResult {
  weeksAgo: number;
  /** Directions in force across all personas this week. */
  directions: number;
  signals: number;
}

export interface AdoptionResult {
  stages: AdoptionStageResult[];
}

interface Staged {
  scenario: ScenarioSignal;
  receivedAt: Date;
}

const YAML = /\.ya?ml$/;

function directionFilesFor(scenario: PersonaScenario, directionsRoot: string): string[] {
  const dir = join(directionsRoot, "demo", scenario.id);
  return orderDirectionFiles(readdirSync(dir).filter((f) => YAML.test(f)), scenario.directionFiles);
}

/** The ids loadDirections() gives a file in a persona's directory: its name without the extension. */
const directionId = (file: string): string => file.replace(YAML, "");

export async function replayAdoption(
  db: Db,
  scenarios: PersonaScenario[],
  directionsRoot: string,
  now: Date = new Date(),
): Promise<AdoptionResult> {
  const loaded = new Map<string, Set<string>>(scenarios.map((s) => [s.id, new Set<string>()]));
  const results: AdoptionStageResult[] = [];

  // Same switch the ordinary replay flips: without it the kill switch would
  // block every autonomous send, and no Direction could show that it sends.
  const previousSendEnabled = process.env["MIND_SEND_ENABLED"];
  process.env["MIND_SEND_ENABLED"] = "true";
  const adapters = new AdapterRegistry();
  adapters.register(new DemoEmailAdapter() satisfies Adapter);

  try {
    for (const stage of ADOPTION_STAGES) {
      const anchor = stageAnchor(stage.weeksAgo, now);
      let inForce = 0;

      // 1. Put this week's Directions in force, for every persona, before any
      //    signal of the week is ingested.
      for (const scenario of scenarios) {
        const files = directionFilesFor(scenario, directionsRoot);
        const subset = files.slice(0, directionsInStage(files.length, stage.share));
        inForce += subset.length;

        const have = loaded.get(scenario.id) ?? new Set<string>();
        const tmp = mkdtempSync(join(tmpdir(), "mind-adoption-"));
        try {
          for (const f of subset) copyFileSync(join(directionsRoot, "demo", scenario.id, f), join(tmp, f));
          loadDirections(db, tmp);
        } finally {
          rmSync(tmp, { recursive: true, force: true });
        }

        const added = subset.map(directionId).filter((id) => !have.has(id));
        if (added.length > 0) {
          const at = anchor.toISOString();
          db.update(directions)
            .set({ createdAt: at, updatedAt: at })
            .where(inArray(directions.id, added))
            .run();
        }
        for (const id of added) have.add(id);
        loaded.set(scenario.id, have);
      }

      // 2. Replay the persona's traffic for the week.
      const staged = new Map<string, Staged[]>();
      let count = 0;
      for (const scenario of scenarios) {
        const traffic = scenario.signals
          .filter((s) => s.era === "historical")
          .sort((a, b) => a.atHour - b.atHour)
          .slice(0, STAGE_SIGNAL_CAP);

        const rows: Staged[] = [];
        for (const [i, s] of traffic.entries()) {
          const receivedAt = stageSignalTime(anchor, i);
          const base = s.signal;
          const signal: NewSignal = {
            ...base,
            externalId: stageId(base.externalId, stage.weeksAgo),
            threadId: base.threadId ? stageId(base.threadId, stage.weeksAgo) : null,
            ...(base.dedupeId ? { dedupeId: stageId(base.dedupeId, stage.weeksAgo) } : {}),
            receivedAt,
            urgencyHint: base.urgencyHint ?? null,
          };
          await ingest(db, signal, adapters);
          rows.push({
            scenario: { ...s, signal: { ...base, externalId: signal.externalId } },
            receivedAt,
          });
          count++;
        }
        staged.set(scenario.id, rows);
      }

      // 3. The operator reacted to those drafts at the time; settle them and
      //    date everything to the week it belongs to.
      for (const rows of staged.values()) {
        resolveHistoricalActions(
          db,
          rows.map((r) => r.scenario),
        );
        for (const row of rows) backdate(db, row);
      }

      results.push({ weeksAgo: stage.weeksAgo, directions: inForce, signals: count });
    }
  } finally {
    if (previousSendEnabled === undefined) delete process.env["MIND_SEND_ENABLED"];
    else process.env["MIND_SEND_ENABLED"] = previousSendEnabled;
  }

  return { stages: results };
}

/** Dates a replayed signal's Thought and Actions to the signal, and closes the Thought. */
function backdate(db: Db, row: Staged): void {
  const sig = db
    .select()
    .from(signals)
    .where(eq(signals.externalId, row.scenario.signal.externalId))
    .get();
  if (!sig) return;
  const at = row.receivedAt.toISOString();

  if (sig.thoughtId) {
    // "closed" is ThoughtState.closed: finished, so it stays out of the Queue.
    db.update(thoughts)
      .set({ createdAt: at, updatedAt: at, state: "closed" })
      .where(eq(thoughts.id, sig.thoughtId))
      .run();
  }
  db.update(actions).set({ createdAt: at }).where(eq(actions.signalId, sig.id)).run();
  db.update(actions)
    .set({ sentAt: at })
    .where(and(eq(actions.signalId, sig.id), eq(actions.status, "sent")))
    .run();
}
