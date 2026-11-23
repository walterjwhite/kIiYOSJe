import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { configDir } from "@mind/core";

/**
 * Where the operator's Directions live: `MIND_DIRECTIONS_DIR`, else
 * `directions/` in the config directory (`~/.config/kIiYOSJe/mind/directions`).
 *
 * The repo's `directions/` folder holds samples only. They are never loaded by
 * default: copy the ones you want into this folder (see README, "Directions").
 * The demo sets `MIND_DIRECTIONS_DIR` to the samples itself.
 */
export function directionsRoot(): string {
  return process.env["MIND_DIRECTIONS_DIR"] ?? join(configDir(), "directions");
}

/** The folder, created empty and owner-only when missing, so Directions can be added from the editor. */
export function ensureDirectionsRoot(): string {
  const dir = directionsRoot();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
