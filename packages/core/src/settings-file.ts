/**
 * Reading and writing one operator settings file in the config directory.
 *
 * The file is YAML (so the operator can comment it), validated with zod. A
 * missing, unreadable, or invalid file gives the defaults, so a bad edit never
 * stops the server. A write edits the existing document and keeps its comments
 * (yaml-file.ts); it is atomic and mode 600.
 */

import { join } from "node:path";
import type { z } from "zod";
import { configDir, ensureDirs } from "./config.js";
import { readYamlFile, writeYamlFile } from "./yaml-file.js";

export function readSettingsFile<S extends z.ZodType>(
  name: string,
  schema: S,
  defaults: z.output<S>,
): z.output<S> {
  const stored = readYamlFile(join(configDir(), name));
  if (stored === undefined) {
    return schema.safeParse({}).success ? schema.parse({}) : defaults;
  }
  const parsed = schema.safeParse(typeof stored === "object" && stored ? stored : {});
  return parsed.success ? parsed.data : defaults;
}

export function writeSettingsFile(name: string, value: object): void {
  ensureDirs();
  writeYamlFile(join(configDir(), name), { ...value });
}
