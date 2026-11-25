/**
 * Adapter packs: the manifest, the list of enabled packs, and where packs live
 * (spec: .kiro/specs/adapter-packs).
 *
 * A pack is a folder under `<config dir>/adapters/<id>/` with an `adapter.json`
 * manifest. It is installed off, and runs as its own process only after the operator
 * enables it. Everything here is pure data and file layout; spawning is in
 * `@mind/adapters`.
 */

import { join } from "node:path";
import { z } from "zod";
import { configDir } from "./config.js";
import { readSettingsFile, writeSettingsFile } from "./settings-file.js";

/** Lower-case letters, digits, and hyphens; starts with a letter; at most 40 characters. */
export const PACK_ID = /^[a-z][a-z0-9-]{0,39}$/;

/** Adapter ids that belong to adapters built into mind. A pack cannot take them. */
export const BUILT_IN_ADAPTER_IDS: readonly string[] = [
  "gmail",
  "outlook",
  "gmessages",
  "calendar",
  "github",
  "jira",
];

/**
 * A path inside a pack folder, written the same way on every platform: relative, with
 * forward slashes, no `..`, no drive letter, no UNC path. Real-path containment is checked
 * again when the pack is installed and started.
 */
export const PackRelativePath = z
  .string()
  .min(1)
  .max(200)
  .refine((p) => !p.includes("\\"), "use forward slashes")
  .refine((p) => !p.startsWith("/"), "must be relative to the pack folder")
  .refine((p) => !/^[A-Za-z]:/.test(p), "must not start with a drive letter")
  .refine((p) => !p.split("/").includes(".."), "must not contain ..")
  .refine((p) => !p.includes("\0"), "must not contain a null character");

export const PackManifestSchema = z.object({
  id: z.string().regex(PACK_ID, "lower-case letters, digits and hyphens, at most 40"),
  name: z.string().trim().min(1).max(80),
  version: z.string().trim().min(1).max(40),
  publisher: z.string().trim().min(1).max(80),
  protocol: z.literal(1),
  /** `node` runs a script with the server's own Node; `executable` runs a program in the folder. */
  runtime: z.enum(["node", "executable"]),
  entry: z.union([
    PackRelativePath,
    z.object({
      linux: PackRelativePath.optional(),
      darwin: PackRelativePath.optional(),
      win32: PackRelativePath.optional(),
    }),
  ]),
  args: z.array(z.string().max(200)).max(20).default([]),
  credentials: z
    .object({
      /** The one `credentials.yml` section the pack may read. */
      section: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
      /** The keys it needs. They reach the pack as `MIND_PACK_<KEY>`. */
      keys: z
        .array(z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,39}$/))
        .max(10)
        .default([]),
    })
    .optional(),
  /** What it reads and from where, in a sentence the operator sees before installing. */
  reads: z.string().trim().min(1).max(300),
  canSend: z.boolean().default(false),
  /** The hosts it says it contacts. Documentation, not enforced. */
  hosts: z.array(z.string().max(120)).max(20).default([]),
  /** An SPDX license id. */
  license: z.string().trim().min(1).max(60),
});
export type PackManifest = z.output<typeof PackManifestSchema>;

/** The pack's entry for a platform, or null when the manifest has none for it. */
export function packEntry(manifest: PackManifest, platform: NodeJS.Platform): string | null {
  if (typeof manifest.entry === "string") return manifest.entry;
  const e = manifest.entry as Partial<Record<string, string>>;
  return e[platform] ?? null;
}

const FILE = "adapters.yml";

export const AdaptersFileSchema = z.object({
  /** Packs the operator has enabled. Empty by default: nothing runs. */
  enabled: z.array(z.string().regex(PACK_ID)).default([]),
  /** Packs whose `send` the operator has switched on. Empty by default. */
  sendEnabled: z.array(z.string().regex(PACK_ID)).default([]),
  /** Settings handed to a pack at `start`, by pack id. Edited by hand in v1. */
  settings: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
});
export type AdaptersFile = z.output<typeof AdaptersFileSchema>;

export const DEFAULT_ADAPTERS_FILE: AdaptersFile = AdaptersFileSchema.parse({});

export function adaptersFile(): AdaptersFile {
  return readSettingsFile(FILE, AdaptersFileSchema, DEFAULT_ADAPTERS_FILE);
}

export function writeAdaptersFile(file: AdaptersFile): void {
  writeSettingsFile(FILE, file);
}

/** `<config dir>/adapters`, where installed packs live. */
export function packsDir(): string {
  return join(configDir(), "adapters");
}

export function packDir(id: string): string {
  return join(packsDir(), id);
}
