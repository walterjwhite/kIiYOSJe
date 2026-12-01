#!/usr/bin/env node

/**
 * mind-demo CLI — seed, reset, or summarize the demo database.
 *
 * Usage:
 *   mind-demo seed [persona...] [--no-adoption]
 *                                 Reset and seed the demo DB (default: all personas). Also replays
 *                                 earlier weeks while Directions are adopted, for the coverage curve
 *                                 (--no-adoption skips them and roughly a third of the model calls)
 *   mind-demo reset               Delete the demo DB
 *   mind-demo signal-remove <id | dedupe-key> | --sender <address>
 *                                 Delete a bad signal from the demo DB, with its actions,
 *                                 events, and Queue order/plan entries (the API has no
 *                                 delete-signal route)
 *   mind-demo summary             Print a per-persona metrics summary from the demo DB
 *   mind-demo snapshot            Save the seeded demo DB as the committed snapshot
 *   mind-demo restore [--force] [--exact]
 *                                 Restore the snapshot as the demo DB (only if it is missing,
 *                                 unless --force), with timestamps moved to now
 *
 * The demo DB never touches ~/.data/kIiYOSJe/mind/mind.db — see seed.ts.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actions, aiConfigPath, directions, signals, thoughts } from "@mind/core";
import { FALLBACK_DIRECTION_ID, weeklyCoverage } from "@mind/pipeline";
import { sql } from "drizzle-orm";
import { useDemoIsolation } from "./demo-config.js";
import {
  ALL_PERSONAS,
  assertDemoDbPath,
  type DemoSignalSelector,
  demoDbPath,
  removeDemoSignals,
  resetDemoDb,
  seedDemo,
} from "./index.js";
import { seedOutcomeNote } from "./outcome-note.js";
import { createSnapshot, describeAiConfig, restoreSnapshot } from "./snapshot.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
// packages/demo-data/dist/cli.js -> walk up to workspace root -> directions/
const DIRECTIONS_ROOT = join(__dirname, "..", "..", "..", "directions");

const [, , command, ...args] = process.argv;

// Every command resolves demo paths and may read config — isolate first so
// summary/reset hit the same demo.db demo:serve uses.
useDemoIsolation();

switch (command) {
  case "seed": {
    const { aiConfigured, aiProvider } = await import("@mind/core");
    if (!aiConfigured()) {
      console.error(
        [
          "No AI provider is configured — classify()/draft() would run as stubs and",
          "every signal would simply escalate. Configure one first:",
          "",
          "  Local (free, no key): start Ollama (`ollama serve`) and pull a model",
          "  (`ollama pull qwen2.5:3b-instruct`). ollama is the default provider,",
          "  so no further config is needed once it's running.",
          "",
          "  Cerebras (fast, ~2 minutes): set CEREBRAS_API_KEY and run with",
          "  MIND_DEMO_AI=cerebras (see demo/ai.cerebras.yml).",
          "",
          "  Other cloud: use the 'mind: Configure AI Provider' command in VS Code, or",
          `  write ${aiConfigPath()} directly.`,
        ].join("\n"),
      );
      process.exit(1);
    }
    console.log(
      `Using provider: ${aiProvider()} (config: ${aiConfigPath()}). This calls a real model for every signal — expect this to take a while.\n`,
    );

    resetDemoDb();
    const adoption = !args.includes("--no-adoption");
    const requested =
      args.filter((a) => !a.startsWith("--")).length > 0
        ? ALL_PERSONAS.filter((p) => args.includes(p.id))
        : ALL_PERSONAS;

    if (requested.length === 0) {
      console.error(`No matching persona. Choices: ${ALL_PERSONAS.map((p) => p.id).join(", ")}`);
      process.exit(1);
    }

    const { results, adoption: adopted } = await seedDemo(DIRECTIONS_ROOT, requested, { adoption });

    console.log(`Seeded demo database at ${demoDbPath()}\n`);
    for (const r of results) {
      const persona = ALL_PERSONAS.find((p) => p.id === r.personaId)!;
      console.log(`${persona.displayName} (${r.personaId})`);
      console.log(`  ${persona.pitch}\n`);
      console.log(
        `  signals: ${r.signalsIngested}  historical sent: ${r.historicalResolved.sent}  historical discarded: ${r.historicalResolved.discarded}  live proposed: ${r.liveLeftProposed}  learning proposals: ${r.learningProposals}\n`,
      );
    }
    if (adopted) {
      console.log("Earlier weeks (Directions adopted a batch at a time):");
      for (const st of adopted.stages) {
        console.log(
          `  ${st.weeksAgo} week(s) ago: ${st.directions} Directions in force, ${st.signals} signals`,
        );
      }
      console.log("  Run `mind-demo summary` for the coverage curve this produced.\n");
    }
    console.log(seedOutcomeNote(results));
    break;
  }

  case "reset": {
    resetDemoDb();
    console.log(`Removed demo database at ${demoDbPath()}`);
    break;
  }

  case "signal-remove": {
    const { openDb } = await import("@mind/core");
    const demoPath = demoDbPath();
    assertDemoDbPath(demoPath);

    // `--sender <address>` for "every one of these", otherwise one signal by
    // id or dedupe key — the id is what GET /signals and the panels show.
    const senderAt = args.indexOf("--sender");
    const sender = senderAt >= 0 ? (args[senderAt + 1] ?? "").trim() : "";
    const ref = args.find(
      (arg, i) => !arg.startsWith("--") && (senderAt < 0 || (i !== senderAt && i !== senderAt + 1)),
    );
    let selector: DemoSignalSelector | null = null;
    if (senderAt >= 0) {
      if (!sender) {
        console.error("Usage: mind-demo signal-remove --sender <address>");
        process.exit(1);
      }
      selector = { sender };
    } else if (ref) {
      selector = { ref };
    }
    if (!selector) {
      console.error("Usage: mind-demo signal-remove <signal-id | dedupe-key> [--sender <address>]");
      process.exit(1);
    }

    const removed = removeDemoSignals(openDb(demoPath), selector);
    if (removed.length === 0) {
      const what = "sender" in selector ? `sender ${selector.sender}` : `ref ${selector.ref}`;
      console.error(`No signal in ${demoPath} matches ${what}.`);
      process.exit(1);
    }

    console.log(`Removed ${removed.length} signal(s) from ${demoPath}`);
    for (const r of removed) {
      console.log(`  ${r.id}  ${r.sender}  ${r.subject ?? "(no subject)"}  (was ${r.disposition})`);
      console.log(`    deleted ${r.actions} action(s) and ${r.events} event(s)`);
      if (r.thoughtId) {
        console.log(
          `    left Thought ${r.thoughtId} in place — remove that goal separately if it was only for this signal`,
        );
      }
    }
    break;
  }

  case "snapshot": {
    const demoPath = demoDbPath();
    assertDemoDbPath(demoPath);
    const ai = describeAiConfig(process.env["MIND_AI_CONFIG"]);
    const meta = createSnapshot(demoPath, ai);
    console.log(
      `Saved snapshot of ${demoPath}: ${meta.signals} signals, ${meta.thoughts} Thoughts` +
        `${meta.model ? ` (${meta.provider ?? "model"}: ${meta.model})` : ""}.\n` +
        "Commit packages/demo-data/snapshot/ to share it.",
    );
    break;
  }

  case "restore": {
    const demoPath = demoDbPath();
    assertDemoDbPath(demoPath);
    const result = restoreSnapshot(demoPath, {
      force: args.includes("--force"),
      mode: args.includes("--exact") ? "exact" : "weeks",
    });
    if (result.restored) {
      const days = (result.shiftedSeconds / 86400).toFixed(0);
      console.log(
        `Restored the demo snapshot (taken ${result.meta.createdAt}) to ${demoPath}; ` +
          `timestamps moved forward ${days} days.`,
      );
    } else if (result.reason === "exists") {
      console.log(`${demoPath} already exists; leaving it alone. Pass --force to replace it.`);
    } else {
      console.log("No snapshot found. Run `npm run demo:seed`, then `npm run demo:snapshot`.");
      process.exitCode = 1;
    }
    break;
  }

  case "summary": {
    const { openDb } = await import("@mind/core");
    const demoPath = demoDbPath();
    assertDemoDbPath(demoPath);
    const db = openDb(demoPath);

    const signalCount = db.select({ count: sql<number>`count(*)` }).from(signals).get();
    const thoughtCount = db.select({ count: sql<number>`count(*)` }).from(thoughts).get();
    const absorbed = db
      .select({ count: sql<number>`count(*)` })
      .from(signals)
      .where(sql`${signals.disposition} = 'absorbed'`)
      .get();
    const escalated = db
      .select({ count: sql<number>`count(*)` })
      .from(signals)
      .where(sql`${signals.disposition} = 'escalated'`)
      .get();
    const sent = db
      .select({ count: sql<number>`count(*)` })
      .from(actions)
      .where(sql`${actions.status} = 'sent'`)
      .get();
    const discarded = db
      .select({ count: sql<number>`count(*)` })
      .from(actions)
      .where(sql`${actions.status} = 'discarded'`)
      .get();
    const disabledDirs = db
      .select({ id: directions.id, name: directions.name })
      .from(directions)
      .where(sql`${directions.enabled} = 0`)
      .all();

    const s = signalCount?.count ?? 0;
    const t = thoughtCount?.count ?? 0;

    console.log(`Signals:            ${s}`);
    console.log(`Thoughts:           ${t}`);
    console.log(`Signal/Thought ratio: ${t > 0 ? (s / t).toFixed(2) : "n/a"}`);
    console.log(`Absorbed:           ${absorbed?.count ?? 0}`);
    console.log(`Escalated:          ${escalated?.count ?? 0}`);
    console.log(`Actions sent:       ${sent?.count ?? 0}`);
    console.log(`Actions discarded:  ${discarded?.count ?? 0}`);
    console.log(
      `Auto-disabled directions: ${disabledDirs.map((d) => d.name).join(", ") || "none"}`,
    );

    // The curve Analytics draws: absorb rate by week against Directions in
    // force, counting explicit Directions only (the catch-all is excluded, as
    // in GET /metrics/coverage).
    const coverage = weeklyCoverage(
      {
        signals: db
          .select({
            receivedAt: signals.receivedAt,
            disposition: signals.disposition,
            directionId: signals.directionId,
          })
          .from(signals)
          .all()
          .filter((r) => r.directionId !== FALLBACK_DIRECTION_ID),
        thoughts: db.select({ createdAt: thoughts.createdAt }).from(thoughts).all(),
        directions: db
          .select({ createdAt: directions.createdAt, enabled: directions.enabled })
          .from(directions)
          .all(),
      },
      { weeks: 6 },
    );
    console.log("\nCoverage by week (explicit Directions only):");
    console.log("  week starting  Directions  signals  absorbed  absorb rate");
    for (const b of coverage.buckets.filter((x) => x.signals > 0 || x.directions > 0)) {
      const rate = b.absorbRate === null ? "n/a" : `${Math.round(b.absorbRate * 100)}%`;
      console.log(
        `  ${b.weekStart}  ${String(b.directions).padStart(11)}  ${String(b.signals).padStart(7)}  ${String(b.absorbed).padStart(8)}  ${rate.padStart(11)}`,
      );
    }
    break;
  }

  default: {
    console.log(
      [
        "mind-demo — seed, reset, or summarize the demo database",
        "",
        "Commands:",
        "  mind-demo seed [persona...] [--no-adoption]   Reset and seed (default: all personas)",
        `                                Choices: ${ALL_PERSONAS.map((p) => p.id).join(", ")}`,
        "  mind-demo reset               Delete the demo database",
        "  mind-demo signal-remove <id | dedupe-key> | --sender <address>",
        "                                Delete a bad signal, its actions, and its events",
        "  mind-demo summary             Print a metrics summary",
        "  mind-demo snapshot            Save the seeded demo DB as the committed snapshot",
        "  mind-demo restore [--force] [--exact]   Restore the snapshot (only if the demo DB is missing)",
      ].join("\n"),
    );
    if (command && command !== "help") {
      console.error(`\nUnknown command: ${command}`);
      process.exit(1);
    }
  }
}
