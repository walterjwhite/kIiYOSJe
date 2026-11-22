/**
 * Reading and writing one operator settings file in the config directory.
 *
 * The file is JSON, validated with zod. A missing, unreadable, or invalid file gives
 * the defaults, so a bad edit never stops the server. Writes are atomic (write a
 * temporary file, then rename) and mode 600.
 */

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { configDir, ensureDirs } from "./config.js";

export function readSettingsFile<S extends z.ZodType>(
  name: string,
  schema: S,
  defaults: z.output<S>,
): z.output<S> {
  let stored: unknown = {};
  try {
    stored = JSON.parse(readFileSync(join(configDir(), name), "utf8"));
  } catch {
    return schema.safeParse({}).success ? schema.parse({}) : defaults;
  }
  const parsed = schema.safeParse(typeof stored === "object" && stored ? stored : {});
  return parsed.success ? parsed.data : defaults;
}

export function writeSettingsFile(name: string, value: unknown): void {
  ensureDirs();
  const path = join(configDir(), name);
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(tmp, path);
}
