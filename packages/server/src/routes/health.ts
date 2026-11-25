import type { Db } from "@mind/core";
import type { AdapterRegistry } from "@mind/pipeline";
import { deferredCount, lastResolutionPass, resilienceState } from "@mind/pipeline";
import { Hono } from "hono";

export function healthRouter(adapters: AdapterRegistry, db: Db) {
  const app = new Hono();

  app.get("/", (c) => {
    const adapterStatus = adapters.all().map((a) => ({
      id: a.id,
      account: a.account,
      canSend: a.capabilities.canSend,
      canStream: a.capabilities.canStream,
      // The adapter's own state, when it reports one (adapter packs do).
      ...(a.describe ? { status: a.describe() } : {}),
    }));

    return c.json({
      ok: true,
      uptime: process.uptime(),
      adapters: adapterStatus,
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
