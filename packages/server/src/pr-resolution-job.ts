/**
 * Runs the pull request and issue resolution pass (pipeline pr-resolution.ts)
 * every five minutes, the GitHub adapter's own cadence. The rules are read from
 * the Direction files each pass, so an edited file applies on the next one. One
 * pass at a time; a slow pass is skipped, not queued.
 */

import { type Db, logger } from "@mind/core";
import { type AdapterRegistry, loadResolveRules, runResolution } from "@mind/pipeline";
import { directionsRoot } from "./directions-dir.js";

const log = logger.child({ module: "pr-resolution-job" });
const INTERVAL_MS = 5 * 60_000;
const FIRST_DELAY_MS = 30_000;

export function startPrResolution(db: Db, adapters: AdapterRegistry): () => void {
  let running = false;
  const tick = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await runResolution(db, adapters, loadResolveRules(directionsRoot()));
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.name : typeof err }, "pr-resolution: pass failed");
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void tick(), FIRST_DELAY_MS);
  const every = setInterval(() => void tick(), INTERVAL_MS);
  first.unref?.();
  every.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
