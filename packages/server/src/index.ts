/**
 * Server entry point. Called by the CLI's `mind start` command.
 */

import { serve } from "@hono/node-server";
import { registerDefaultAdapters } from "@mind/adapters";
import {
  assertSecretFilesPrivate,
  closeDb,
  getRawDb,
  logger,
  openDb,
  SERVER_HOST,
  SERVER_PORT,
  serverBindHost,
  tokenPath,
} from "@mind/core";
import {
  AdapterRegistry,
  ensureFallbackDirection,
  ingest,
  loadDirections,
  recoverInterruptedSends,
  reloadPolicyStore,
  startActivityJob,
  startBackupJob,
  startConversationExpiry,
  startDeferredRetry,
  startEscalationChecker,
  startLearningLoop,
  startRetentionJob,
  startStatusWriter,
  updateStatus,
} from "@mind/pipeline";
import { buildApp } from "./app.js";
import { underTest } from "./auth.js";
import { ensureDirectionsRoot } from "./directions-dir.js";
import { recordModelCalls } from "./model-call-events.js";
import { createPackManager } from "./packs.js";
import { startPrResolution } from "./pr-resolution-job.js";

export { directionsRoot, ensureDirectionsRoot } from "./directions-dir.js";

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
  // A token or credentials file others can read is a leak in waiting: refuse to run, with the fix.
  assertSecretFilesPrivate();
  const db = openDb();

  // A send claimed before a crash may or may not have reached the provider. Mark it failed,
  // with an event saying so, before any adapter starts. It is never retried by itself.
  const interrupted = recoverInterruptedSends(db);
  if (interrupted > 0) {
    logger.warn(
      { count: interrupted },
      "sends were interrupted by the last shutdown; check the provider's Sent folder (action.send_interrupted events)",
    );
  }
  if (process.env["MIND_TEST_TOKEN"] !== undefined && !underTest()) {
    logger.warn("MIND_TEST_TOKEN is set and ignored: it only applies under the test runner");
  }

  ensureFallbackDirection(db);

  const dRoot = ensureDirectionsRoot();
  loadDirections(db, dRoot);
  // Policies/effectors are read lazily by the capability check; load once at
  // startup so parse problems surface in the log before the first signal.
  reloadPolicyStore();

  process.on("SIGHUP", () => {
    logger.info("SIGHUP: reloading directions");
    loadDirections(db, dRoot);
    reloadPolicyStore();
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
  startActivityJob(db);
  recordModelCalls(db);

  installShutdown(adapters, packs);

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
      logger.debug({ tokenPath: tokenPath() }, "API token location");
      // Write initial status immediately.
      updateStatus(db, adapters);
    },
  );
}

/** Longest wait for one adapter or pack to stop at shutdown. */
const STOP_TIMEOUT_MS = 5_000;

/**
 * On SIGINT or SIGTERM: stop the sources so nothing new arrives, fold the WAL into the
 * database, and exit 0 (`operations` requirement 7). A send in flight that does not finish is
 * recovered as interrupted at the next start (send-intent.ts). A second signal exits at once.
 */
function installShutdown(adapters: AdapterRegistry, packs: { stopAll(): Promise<void> }): void {
  let stopping = false;
  const stop = async (signal: NodeJS.Signals) => {
    // A second signal while stopping means "now".
    if (stopping) process.exit(1);
    stopping = true;
    logger.info({ signal }, "shutting down");
    const within = (p: Promise<unknown>) =>
      Promise.race([p, new Promise((resolve) => setTimeout(resolve, STOP_TIMEOUT_MS).unref())]);
    // Promise.resolve().then(...) turns a synchronous throw from a stop() into a rejection.
    await Promise.allSettled([
      within(Promise.resolve().then(() => packs.stopAll())),
      ...adapters.all().map((a) => within(Promise.resolve().then(() => a.stop()))),
    ]);
    try {
      closeDb(getRawDb());
    } catch (err) {
      logger.warn(
        { errorType: err instanceof Error ? err.name : typeof err },
        "shutdown: database close failed",
      );
    }
    logger.info("stopped");
    process.exit(0);
  };
  process.on("SIGINT", (s) => void stop(s));
  process.on("SIGTERM", (s) => void stop(s));
}
