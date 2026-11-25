/**
 * Everything about adapter packs that depends on the operating system.
 *
 * Each function takes the platform as an argument, so Linux, macOS, and Windows
 * behaviour is tested on any machine (spec: adapter-packs, requirement 10). Nothing else
 * in the pack code reads `process.platform`. What has only been tested with an injected
 * platform is unverified until it has run on that platform.
 */

import * as nodePath from "node:path";
import { type PackManifest, packEntry } from "@mind/core";

export type Platform = NodeJS.Platform;

const pathFor = (platform: Platform): typeof nodePath.posix =>
  platform === "win32" ? nodePath.win32 : nodePath.posix;

/** True when `target` is `root` or inside it, by the platform's own path rules. */
export function isInside(root: string, target: string, platform: Platform): boolean {
  const p = pathFor(platform);
  const rel = p.relative(p.resolve(root), p.resolve(target));
  if (rel === "") return true;
  // A different drive on Windows comes back absolute; ".." names a parent.
  return !p.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${p.sep}`);
}

/** Looks a variable up the way the platform does: Windows names are case-insensitive. */
function envValue(source: NodeJS.ProcessEnv, name: string, platform: Platform): string | undefined {
  if (platform !== "win32") return source[name];
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(source)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return undefined;
}

const COMMON = ["LANG", "LC_ALL", "LC_CTYPE", "TZ"];
const KEPT: Record<"posix" | "win32", readonly string[]> = {
  posix: ["PATH", ...COMMON],
  // SystemRoot is needed for Node to start on Windows. TEMP and TMP for temporary files.
  win32: ["SystemRoot", "PATH", "TEMP", "TMP", ...COMMON],
};

/**
 * The environment a pack gets: what the platform needs to run a program, the home
 * directory set to the pack folder, and the pack's own credentials as `MIND_PACK_<KEY>`.
 * Never the server's token, database path, other credentials, or model keys.
 */
export function scrubbedEnv(
  platform: Platform,
  source: NodeJS.ProcessEnv,
  packFolder: string,
  credentials: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of platform === "win32" ? KEPT.win32 : KEPT.posix) {
    const value = envValue(source, name, platform);
    if (value !== undefined) out[name] = value;
  }
  out["HOME"] = packFolder;
  if (platform === "win32") out["USERPROFILE"] = packFolder;
  for (const [key, value] of Object.entries(credentials)) {
    out[`MIND_PACK_${key.toUpperCase()}`] = value;
  }
  return out;
}

export interface Program {
  readonly program: string;
  readonly args: string[];
}

export class PackProgramError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackProgramError";
  }
}

const NODE_FILE = /\.(?:mjs|cjs|js)$/i;

/**
 * What to run for a pack on this platform. A `node` pack runs with the server's own Node
 * (`execPath`), never a lookup on PATH. An `executable` is the program in the pack folder;
 * on Windows it must be an `.exe`, because `.cmd` and `.bat` need a shell. Never a shell.
 */
export function resolveProgram(
  manifest: PackManifest,
  platform: Platform,
  folder: string,
  execPath: string,
): Program {
  const entry = packEntry(manifest, platform);
  if (entry === null) {
    throw new PackProgramError(`this pack has no program for ${platform}`);
  }
  const p = pathFor(platform);
  const entryPath = p.resolve(folder, ...entry.split("/"));
  if (!isInside(folder, entryPath, platform) || entryPath === p.resolve(folder)) {
    throw new PackProgramError("the pack's program is outside its folder");
  }
  if (manifest.runtime === "node") {
    if (!NODE_FILE.test(entry))
      throw new PackProgramError("a node pack's entry must be a .js, .mjs or .cjs file");
    return { program: execPath, args: [entryPath, ...manifest.args] };
  }
  if (platform === "win32" && !/\.exe$/i.test(entry)) {
    throw new PackProgramError(
      "on Windows a program must be an .exe: .cmd and .bat files need a shell, which packs never use",
    );
  }
  return { program: entryPath, args: [...manifest.args] };
}

/** How to stop a pack and everything it started. */
export type StopPlan =
  | { kind: "signal-group"; pid: number }
  | { kind: "command"; command: string; args: string[] };

export function stopPlan(platform: Platform, pid: number): StopPlan {
  if (platform === "win32") {
    return { kind: "command", command: "taskkill", args: ["/pid", String(pid), "/T", "/F"] };
  }
  return { kind: "signal-group", pid };
}

/** Whether to start a pack in its own process group, so the whole group can be stopped. */
export function ownProcessGroup(platform: Platform): boolean {
  return platform !== "win32";
}

/**
 * The text of a manifest `entry` problem, or null. Used at install time to refuse a
 * pack that cannot run on this platform before anything is copied.
 */
export function platformProblem(manifest: PackManifest, platform: Platform): string | null {
  try {
    resolveProgram(
      manifest,
      platform,
      platform === "win32" ? "C:\\pack" : "/pack",
      process.execPath,
    );
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
