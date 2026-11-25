/**
 * /adapters — built-in sources and installed adapter packs (spec: adapter-packs).
 *
 * GET    /adapters                 built-in and installed adapters with their state
 * POST   /adapters/inspect         { path }  what a pack folder says about itself; copies nothing
 * POST   /adapters/install         { path }  copies the folder into the config directory, off
 * POST   /adapters/:id/enable      starts the pack (sends stay off)
 * POST   /adapters/:id/disable     stops it and turns its send switch off
 * POST   /adapters/:id/send        { enabled }  the pack's own send switch
 * DELETE /adapters/:id             removes an installed pack
 *
 * Installing never enables, and enabling never turns sending on. A pack cannot be
 * enabled while live adapters are disabled (the demo database). Bodies are validated; errors
 * carry a message about the pack, never message content.
 */

import { zValidator } from "@hono/zod-validator";
import { PackError, type PackManager } from "@mind/adapters";
import { BUILT_IN_ADAPTER_IDS, type Db } from "@mind/core";
import type { AdapterRegistry } from "@mind/pipeline";
import { isAbsolute } from "node:path";
import { Hono } from "hono";
import { z } from "zod";

const PathSchema = z.object({
  path: z
    .string()
    .min(1)
    .max(1000)
    .refine((p) => isAbsolute(p), "give the full path to the pack folder"),
});
const SendSchema = z.object({ enabled: z.boolean() });

/** Runs one pack action. A PackError becomes a 422 the operator can read; anything else a plain 500. */
async function attempt(
  run: () => Promise<unknown>,
): Promise<{ body: unknown; status: 200 | 422 | 500 }> {
  try {
    return { body: await run(), status: 200 };
  } catch (err) {
    if (err instanceof PackError) return { body: { error: err.message }, status: 422 };
    return { body: { error: "could not complete that" }, status: 500 };
  }
}

export function adaptersRouter(
  _db: Db,
  adapters: AdapterRegistry,
  packs: PackManager,
  liveAllowed: () => boolean,
) {
  const app = new Hono();

  app.get("/", async (c) => {
    const installed = await packs.list();
    const packIds = new Set(installed.map((p) => p.id));
    const builtIn = adapters
      .all()
      .filter((a) => !packIds.has(a.id))
      .map((a) => ({
        id: a.id,
        kind: "built-in" as const,
        account: a.account ?? null,
        canSend: a.capabilities.canSend,
        status: a.describe?.() ?? null,
        builtInName: BUILT_IN_ADAPTER_IDS.includes(a.id.split(":")[0] ?? "") ? a.id : null,
      }));
    return c.json({
      platform: process.platform,
      liveAllowed: liveAllowed(),
      builtIn,
      packs: installed,
    });
  });

  app.post("/inspect", zValidator("json", PathSchema), async (c) => {
    const r = await attempt(() => packs.inspect(c.req.valid("json").path));
    return c.json(r.body, r.status);
  });

  app.post("/install", zValidator("json", PathSchema), async (c) => {
    const r = await attempt(async () => ({
      ok: true,
      pack: await packs.install(c.req.valid("json").path),
    }));
    return c.json(r.body, r.status);
  });

  app.post("/:id/enable", async (c) => {
    const r = await attempt(async () => {
      if (!liveAllowed()) throw new PackError("live adapters are disabled for this database");
      await packs.enable(c.req.param("id"));
      return { ok: true };
    });
    return c.json(r.body, r.status);
  });

  app.post("/:id/disable", async (c) => {
    const r = await attempt(async () => {
      await packs.disable(c.req.param("id"));
      return { ok: true };
    });
    return c.json(r.body, r.status);
  });

  app.post("/:id/send", zValidator("json", SendSchema), async (c) => {
    const r = await attempt(async () => {
      await packs.setSend(c.req.param("id"), c.req.valid("json").enabled);
      return { ok: true };
    });
    return c.json(r.body, r.status);
  });

  app.delete("/:id", async (c) => {
    const r = await attempt(async () => {
      await packs.remove(c.req.param("id"));
      return { ok: true };
    });
    return c.json(r.body, r.status);
  });

  return app;
}
