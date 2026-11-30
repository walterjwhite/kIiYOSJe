/**
 * `mind directions list | add <set>` — copy sample Directions into your own
 * Directions folder, so trying the engineer or PM set is one command instead of
 * a manual `cp`.
 *
 * A set is a folder of YAML under the repo's `directions/`. By default the
 * copied files have `autonomy` lowered to `observe`: a sample that sends on its
 * own should not do so until you have watched what it would do (`mind preview`).
 * Existing files are never overwritten without `--force`.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";

/** packages/cli/dist/commands/directions.js -> workspace root -> directions/ */
export function samplesRoot(): string {
  return join(import.meta.dirname, "..", "..", "..", "..", "directions");
}

/** Every folder under `root` that directly holds at least one .yaml file, as a path relative to `root`. */
export function listSets(root: string): string[] {
  const sets: string[] = [];
  const walk = (dir: string): void => {
    const entries = readdirSync(dir);
    if (entries.some((name) => name.endsWith(".yaml") || name.endsWith(".yml"))) {
      sets.push(relative(root, dir).split("\\").join("/") || ".");
    }
    for (const name of entries) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
    }
  };
  if (existsSync(root)) walk(root);
  return sets.sort();
}

/** `autonomy: send` (or draft) becomes `autonomy: observe`; every other line is untouched. */
export function lowerAutonomy(yaml: string): string {
  return yaml.replace(
    /^(autonomy:\s*)(["']?)(?!observe\b)[A-Za-z_-]+\2(\s*(#.*)?)$/gm,
    "$1observe$3",
  );
}

export interface AddResult {
  written: string[];
  skipped: string[];
}

export function addSet(
  root: string,
  set: string,
  target: string,
  options: { force?: boolean; keepAutonomy?: boolean } = {},
): AddResult {
  if (set.split(/[\\/]/).includes("..")) throw new Error(`Not a sample set: ${set}`);
  const source = join(root, set);
  if (!existsSync(source) || !statSync(source).isDirectory()) {
    throw new Error(`No set "${set}". Run \`mind directions list\` for the choices.`);
  }
  const files = readdirSync(source).filter(
    (name) => name.endsWith(".yaml") || name.endsWith(".yml"),
  );
  if (files.length === 0)
    throw new Error(`Set "${set}" holds no Directions (it may be a folder of sets).`);

  mkdirSync(target, { recursive: true, mode: 0o700 });
  const result: AddResult = { written: [], skipped: [] };
  for (const name of files) {
    const to = join(target, name);
    if (existsSync(to) && !options.force) {
      result.skipped.push(name);
      continue;
    }
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    if (options.keepAutonomy) {
      copyFileSync(join(source, name), to);
    } else {
      writeFileSync(to, lowerAutonomy(readFileSync(join(source, name), "utf8")), { mode: 0o600 });
    }
    result.written.push(name);
  }
  return result;
}

export async function directionsCommand(args: string[]): Promise<void> {
  const flags = args.filter((arg) => arg.startsWith("--"));
  const [sub, set] = args.filter((arg) => !arg.startsWith("--"));
  const root = samplesRoot();

  if (sub === "list" || sub === undefined) {
    const sets = listSets(root);
    console.log(sets.length ? sets.map((p) => `  ${p}`).join("\n") : "no sample sets found");
    console.log("\nmind directions add <set> [--force] [--keep-autonomy]");
    return;
  }
  if (sub !== "add" || !set)
    throw new Error("usage: mind directions list | add <set> [--force] [--keep-autonomy]");

  const { ensureDirectionsRoot } = await import("@mind/server");
  const target = ensureDirectionsRoot();
  const result = addSet(root, set, target, {
    force: flags.includes("--force"),
    keepAutonomy: flags.includes("--keep-autonomy"),
  });
  for (const name of result.written) console.log(`added    ${name}`);
  for (const name of result.skipped) console.log(`skipped  ${name} (exists; --force overwrites)`);
  console.log(
    `\n${result.written.length} added to ${target}` +
      (flags.includes("--keep-autonomy") ? "" : " with autonomy set to observe") +
      ".\nReload with `kill -HUP <server pid>` or restart `mind start`, then `mind preview <id>` before enabling sends.",
  );
}
