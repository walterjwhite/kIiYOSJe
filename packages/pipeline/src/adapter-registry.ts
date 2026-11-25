/**
 * Runtime registry of loaded adapters.
 * The pipeline uses this to check capabilities without importing adapters directly.
 */

import type { Adapter } from "@mind/core";

export class AdapterRegistry {
  private readonly map = new Map<string, Adapter>();

  register(adapter: Adapter): void {
    this.map.set(adapter.id, adapter);
  }

  /** Removes an adapter, for a pack the operator disables. Returns whether it was there. */
  unregister(id: string): boolean {
    return this.map.delete(id);
  }

  get(id: string): Adapter | undefined {
    return this.map.get(id);
  }

  all(): Adapter[] {
    return [...this.map.values()];
  }
}
