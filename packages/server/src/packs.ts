/**
 * Builds the adapter pack manager the server uses (spec: adapter-packs). A pack's signals
 * go through the same `ingest` as a built-in adapter's, and what happens to a pack is
 * recorded as an `events` row with ids and counts only.
 */

import { PackManager } from "@mind/adapters";
import { type Db, events, logger, newId } from "@mind/core";
import { type AdapterRegistry, ingest, updateStatus } from "@mind/pipeline";

export function createPackManager(db: Db, adapters: AdapterRegistry): PackManager {
  return new PackManager({
    registry: adapters,
    sink: (signal) => {
      ingest(db, signal, adapters)
        .then(() => updateStatus(db, adapters))
        .catch((err) => logger.error({ err }, "Pipeline error"));
    },
    record: (kind, payload) => {
      db.insert(events)
        .values({ id: newId(), actor: "system", kind, payload: JSON.stringify(payload) })
        .run();
    },
  });
}
