import type { Adapter, AdapterStatus, Db } from "@mind/core";
import type { AdapterRegistry } from "@mind/pipeline";
import { deferredCount, lastResolutionPass, resilienceState } from "@mind/pipeline";
import { Hono } from "hono";

/** Longest `reason` shown. Adapters write fixed text; this only bounds a pack's own words. */
const MAX_REASON_LENGTH = 200;

/**
 * One adapter's line in `/health`. `state` and `lastSuccessAt` are always present:
 * an adapter that does not describe itself is `ok` with no recorded success. Built-in
 * adapters report `not configured`, `ok`, or `failing`; only adapter packs report
 * `observe` (or `disabled`), because a built-in adapter cannot see which Directions
 * are observe-only.
 */
function adapterHealth(adapter: Adapter) {
  const status: AdapterStatus | undefined = adapter.describe?.();
  return {
    id: adapter.id,
    account: adapter.account,
    canSend: adapter.capabilities.canSend,
    canStream: adapter.capabilities.canStream,
    state: status?.state ?? "ok",
    lastSuccessAt: status?.lastSuccessAt ?? null,
    ...(status?.reason ? { reason: status.reason.slice(0, MAX_REASON_LENGTH) } : {}),
    // The adapter's full report, kept for callers that read it (Settings, packs).
    ...(status ? { status } : {}),
  };
}

export function healthRouter(adapters: AdapterRegistry, db: Db) {
  const app = new Hono();

  app.get("/", (c) => {
    return c.json({
      ok: true,
      uptime: process.uptime(),
      adapters: adapters.all().map(adapterHealth),
      // Whether model calls are flowing (`closed`), paused after repeated failures
      // (`open`), or being probed (`half-open`), how many are running or waiting,
      // and how many signals are held until the model answers.
      model: { ...resilienceState(), deferred: deferredCount(db) },
      // Pull request and issue resolution: the last pass, or null before the first.
      resolution: lastResolutionPass(),
    });
  });

  return app;
}
