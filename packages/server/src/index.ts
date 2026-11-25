/**
 * Server entry point. Called by the CLI's `mind start` command.
 */

import { serve } from "@hono/node-server";
import { registerDefaultAdapters } from "@mind/adapters";
import { logger, openDb, SERVER_HOST, SERVER_PORT, serverBindHost } from "@mind/core";
import {
  AdapterRegistry,
  ensureFallbackDirection,
  ingest,
  loadDirections,
  startBackupJob,
  startEscalationChecker,
  startDeferredRetry,
  startConversationExpiry,
  startLearningLoop,
  startRetentionJob,
  startStatusWriter,
  updateStatus,
} from "@mind/pipeline";
import { buildApp } from "./app.js";
import { createPackManager } from "./packs.js";
import { ensureDirectionsRoot } from "./directions-dir.js";
import { startPrResolution } from "./pr-resolution-job.js";
import { recordModelCalls } from "./model-call-events.js";

/**
 * Live sources must never poll real accounts into the demo database. The demo
 * server sets MIND_ADAPTERS=none; the database-name check is a second lock, so
 * a manual `mind start` pointed at demo.db cannot ingest real signals either.
 */
export function liveAdaptersAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  if ((env["MIND_ADAPTERS"] ?? "").trim().toLowerCase() === "none") return false;
  const dbPath = env["MIND_DB_PATH"] ?? "";
  return !/(^|[\\/])demo\.db$/.test(dbPath);
}

export async function startServer(): Promise<void> {
  const db = openDb();

  ensureFallbackDirection(db);

  const dRoot = ensureDirectionsRoot();
  loadDirections(db, dRoot);

  process.on("SIGHUP", () => {
    logger.info("SIGHUP: reloading directions");
    loadDirections(db, dRoot);
  });

  const adapters = new AdapterRegistry();
  const packs = createPackManager(db, adapters);
  if (liveAdaptersAllowed()) {
    registerDefaultAdapters(adapters);

    for (const adapter of adapters.all()) {
      await adapter.start((signal) => {
        ingest(db, signal, adapters)
          .then(() => updateStatus(db, adapters))
          .catch((err) => logger.error({ err }, "Pipeline error"));
      });
    }
    // Adapter packs the operator enabled start after the built-in sources. None is enabled by default.
    await packs.startEnabled();
  } else {
    logger.info("live adapters disabled: demo database, or MIND_ADAPTERS=none");
  }

  startEscalationChecker(db);
  startRetentionJob(db);
  startBackupJob();
  startStatusWriter(db, adapters);
  startLearningLoop(db);
  startConversationExpiry(db);
  startDeferredRetry(db, adapters);
  startPrResolution(db, adapters);
  recordModelCalls(db);

  const app = buildApp(db, adapters, { packs, liveAllowed: liveAdaptersAllowed });
  const host = serverBindHost();
  if (host !== SERVER_HOST) {
    logger.warn(
      { host },
      "mind server is bound beyond loopback; every route still requires a token, but keep the port off untrusted networks",
    );
  }

  serve(
    {
      fetch: app.fetch,
      hostname: host,
      port: SERVER_PORT,
    },
    () => {
      logger.info({ host, port: SERVER_PORT }, "mind server started");
      logger.debug({ tokenPath: "~/.config/kIiYOSJe/mind/token" }, "API token location");
      // Write initial status immediately.
      updateStatus(db, adapters);
    },
  );
}
