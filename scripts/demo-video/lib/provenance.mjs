/**
 * Provenance for demo-video frames: which capture mode produced each file, and
 * when. A `.provenance.json` sidecar sits beside the media in frames/ and is
 * copied through to frames/masked/ by mask.mjs, so pass 1 can tell a synthetic
 * screenshot capture apart from a `--real` screen recording before it assembles
 * anything.
 *
 * Why this exists: frames/ survives between runs by design, and only the
 * `--real` recorder writes .mp4/.mkv/.webm — so a video named after a shot is
 * real-desktop footage unless proven otherwise. A sample run must never use one
 * silently; auditSources() is the decision, and it is pure so it can be tested
 * without ffmpeg.
 *
 * CLI (used by capture-vscode.sh / record-vscode.sh):
 *   node provenance.mjs record <dir> <mode> <name> [name...]
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const PROVENANCE_FILE = ".provenance.json";

const provenancePath = (dir) => path.join(dir, PROVENANCE_FILE);

/** The provenance map for a directory: { "<basename>": { mode, at } }. */
export function readProvenance(dir) {
  const file = provenancePath(dir);
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && parsed.files ? parsed.files : {};
  } catch {
    return {};
  }
}

/** Replace the whole provenance file with `files` ({ name: { mode, at } }). */
export function writeProvenance(dir, files) {
  mkdirSync(dir, { recursive: true });
  const target = provenancePath(dir);
  const temporary = `${target}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ version: 1, files }, null, 2)}\n`);
  renameSync(temporary, target);
}

/**
 * Record that `names` in `dir` were produced by `mode` ("sample" | "real") at
 * `at` (default: now). Existing entries for other files are kept; a name
 * recorded twice keeps the newest timestamp.
 */
export function recordProvenance(dir, mode, names, at = new Date()) {
  const stamp = at instanceof Date ? at.toISOString() : String(at);
  const files = readProvenance(dir);
  for (const name of names) {
    const previous = files[name];
    if (!previous || Date.parse(previous.at) <= Date.parse(stamp)) {
      files[name] = { mode, at: stamp };
    }
  }
  writeProvenance(dir, files);
  return files;
}

/** "just now", "5m", "3h", "12d" — or "unknown age" for an unparseable stamp. */
export function formatAge(at, now = Date.now()) {
  const then = Date.parse(at);
  if (Number.isNaN(then)) return "unknown age";
  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

/**
 * Audit resolved shot sources against provenance before assembly.
 *
 * @param {Array<{ id: string, file: string, kind: "video"|"image" }>} sources
 * @param {Record<string, { mode?: string, at?: string }>} provenance  keyed by basename
 * @param {{ expect?: "sample"|"real"|null, now?: number }} [options]
 * @returns {Array<{ id: string, file: string, severity: "error"|"warn",
 *   reason: string, mode: string|null, at: string|null, age: string }>}
 *
 * Rules:
 *  - Stills are always fine: hand-picked screenshots are the documented reuse path.
 *  - expect "sample": every video is an error — sample capture never writes video,
 *    so a clip is either --real footage or unprovenanced, and neither may be
 *    used silently. reason distinguishes "real-mode recording" from
 *    "video with no provenance record".
 *  - expect "real": a video not recorded by --real is a warning (pre-provenance
 *    recordings and hand-placed clips still work, but are called out).
 *  - expect null/omitted: no gating (standalone mask.mjs/pass1-video.mjs runs).
 */
export function auditSources(sources, provenance, { expect = null, now = Date.now() } = {}) {
  if (expect !== "sample" && expect !== "real") return [];
  const problems = [];
  for (const source of sources) {
    if (source?.kind !== "video" || !source.file) continue;
    const entry = provenance[path.basename(source.file)] ?? null;
    const mode = entry?.mode ?? null;
    const at = entry?.at ?? null;
    const age = at ? formatAge(at, now) : "unknown age";
    if (expect === "sample") {
      problems.push({
        id: source.id,
        file: source.file,
        severity: "error",
        reason: mode === "real" ? "real-mode recording" : "video with no provenance record",
        mode,
        at,
        age,
      });
    } else if (mode !== "real") {
      problems.push({
        id: source.id,
        file: source.file,
        severity: "warn",
        reason: mode === null ? "video with no provenance record" : `recorded as "${mode}"`,
        mode,
        at,
        age,
      });
    }
  }
  return problems;
}

/** One line describing a problem, for mask.mjs/pass1-video.mjs output. */
export function describeProblem(problem) {
  const where = problem.file;
  const when = problem.at
    ? `, recorded ${problem.age}${problem.age === "just now" ? "" : " ago"}`
    : "";
  const mode = problem.mode ? ` (${problem.mode})` : "";
  return `${where}: ${problem.reason}${mode}${when}`;
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const [command, dir, mode, ...names] = process.argv.slice(2);
  if (command !== "record" || !dir || !mode || names.length === 0) {
    console.error("usage: node provenance.mjs record <dir> <mode> <name> [name...]");
    process.exit(2);
  }
  recordProvenance(dir, mode, names);
}
