/**
 * Reading and writing one operator settings file as YAML.
 *
 * Every settings file in the config directory is YAML, so the operator can
 * comment it. A save from the extension must not wipe those comments, so a write
 * edits the existing document: a value that did not change is left exactly as
 * written (its comments with it), a changed value is replaced in place, and a key
 * the writer does not manage is kept. Reading is forgiving, so a bad edit never
 * stops the server: a missing, empty, or invalid file reads as `undefined` and the
 * caller falls back to its defaults.
 *
 * Writes are atomic (a temporary file, then a rename) and mode 600. A file that
 * is not valid YAML is copied to `<name>.bak` before it is replaced, so a typo is
 * never the only copy of someone's settings.
 */

import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { Document, isMap, parse, parseDocument } from "yaml";

/** The parsed file, or undefined when it is missing, empty, or not valid YAML. */
export function readYamlFile(path: string): unknown {
  try {
    const parsed: unknown = parse(readFileSync(path, "utf8"), { logLevel: "error" });
    return parsed === null ? undefined : parsed;
  } catch {
    return undefined;
  }
}

function openDocument(path: string): Document {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return new Document({});
  }
  const doc = parseDocument(text, { logLevel: "error" });
  if (doc.errors.length === 0 && isMap(doc.contents)) return doc;
  if (text.trim() !== "") {
    try {
      writeFileSync(`${path}.bak`, text, { mode: 0o600 });
      // A copy left by an earlier save keeps its old mode unless it is set again.
      chmodSync(`${path}.bak`, 0o600);
    } catch {
      /* the replace below still happens; the copy is a courtesy */
    }
  }
  return new Document({});
}

/**
 * Brings the file in line with `value`. `managed` is the keys this writer owns
 * (default: the keys of `value`): one of them that is `undefined` in `value` is
 * removed. Any other key already in the file stays as the operator left it.
 */
export function writeYamlFile(
  path: string,
  value: Record<string, unknown>,
  managed: readonly string[] = Object.keys(value),
): void {
  const doc = openDocument(path);
  const current = (doc.toJS() ?? {}) as Record<string, unknown>;
  for (const [key, next] of Object.entries(value)) {
    if (next === undefined) continue;
    if (key in current && isDeepStrictEqual(current[key], next)) continue;
    doc.set(key, next);
  }
  for (const key of managed) {
    if (value[key] === undefined && key in current) doc.delete(key);
  }
  const text = doc.toString({ lineWidth: 0 });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, text === "" || text.trim() === "{}" ? "{}\n" : text, { mode: 0o600 });
  renameSync(tmp, path);
}
