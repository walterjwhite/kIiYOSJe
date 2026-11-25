/**
 * Reading, checking, and copying a pack folder (spec: adapter-packs, requirements 1 and 10).
 *
 * A pack is copied as plain files. A symbolic link or a Windows junction anywhere in it is
 * refused (both show up as symbolic links to `lstat`), because a link could point outside
 * the folder. The size is capped. Nothing is run, built, or installed.
 */

import { type PackManifest, PackManifestSchema } from "@mind/core";
import { copyFile, lstat, mkdir, readFile, readdir, realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import { isInside, type Platform } from "./platform.js";

export const MAX_PACK_FILES = 2000;
export const MAX_PACK_BYTES = 50 * 1024 * 1024;
const MAX_DEPTH = 20;
const MAX_MANIFEST_BYTES = 20 * 1024;

export class PackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackError";
  }
}

/** Reads and validates `adapter.json`. The message names the field that is wrong. */
export async function readManifest(folder: string): Promise<PackManifest> {
  const file = join(folder, "adapter.json");
  let text: string;
  try {
    const info = await lstat(file);
    if (!info.isFile()) throw new PackError("adapter.json is not a regular file");
    if (info.size > MAX_MANIFEST_BYTES) throw new PackError("adapter.json is too large");
    text = await readFile(file, "utf8");
  } catch (err) {
    if (err instanceof PackError) throw err;
    throw new PackError("this folder has no adapter.json");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new PackError("adapter.json is not valid JSON");
  }
  const parsed = PackManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const where = first?.path.join(".") || "the manifest";
    throw new PackError(`adapter.json: ${where}: ${first?.message ?? "invalid"}`);
  }
  return parsed.data;
}

export interface FolderScan {
  readonly files: string[];
  readonly directories: string[];
  readonly bytes: number;
}

/** Lists a pack folder, refusing links, anything that is not a file or folder, and size excess. */
export async function scanFolder(root: string): Promise<FolderScan> {
  const files: string[] = [];
  const directories: string[] = [];
  let bytes = 0;
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH) throw new PackError("the folder is nested too deeply");
    for (const name of await readdir(dir)) {
      const full = join(dir, name);
      const rel = relative(root, full);
      const info = await lstat(full);
      if (info.isSymbolicLink()) {
        throw new PackError(`${rel} is a link; packs may not contain links or junctions`);
      }
      if (info.isDirectory()) {
        directories.push(rel);
        await walk(full, depth + 1);
      } else if (info.isFile()) {
        files.push(rel);
        bytes += info.size;
        if (files.length > MAX_PACK_FILES) throw new PackError("the pack has too many files");
        if (bytes > MAX_PACK_BYTES) throw new PackError("the pack is too large");
      } else {
        throw new PackError(`${rel} is not a regular file or folder`);
      }
    }
  };
  await walk(root, 0);
  return { files, directories, bytes };
}

/** Copies a scanned folder. The destination must not exist. */
export async function copyFolder(src: string, dest: string, scan: FolderScan): Promise<void> {
  await mkdir(dest, { recursive: true, mode: 0o700 });
  for (const dir of scan.directories)
    await mkdir(join(dest, dir), { recursive: true, mode: 0o700 });
  for (const file of scan.files) await copyFile(join(src, file), join(dest, file));
}

/** Confirms the real path of a pack's program is inside its real folder. */
export async function programIsContained(
  folder: string,
  program: string,
  platform: Platform,
): Promise<boolean> {
  try {
    return isInside(await realpath(folder), await realpath(program), platform);
  } catch {
    return false;
  }
}
