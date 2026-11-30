#!/usr/bin/env node
/**
 * Pass 1: recordings and stills -> silent video + captions.
 *
 *   node scripts/demo-video/lib/pass1-video.mjs [--frames DIR] [--out DIR] [--no-burn]
 *
 * Input per shot in shots.json, normally in frames/masked/ (mask.mjs output):
 *   <id>.mp4 | .mkv | .webm   a screen recording, kept as video so animations and
 *                             transitions survive; trimmed, or held on its last
 *                             frame, to the shot's length
 *   <id>.png                  a still, for the title cards and any manual frame
 *
 * Shot length is "duration" in shots.json; "auto" means lead-in + narration + gap
 * from "settings", using out/narration.json (run pass2-audio.mjs --tts-only first).
 *
 * Output: <repo-root>/out/video-silent.mp4, captions.srt, manifest.json.
 * A missing source fails the run unless --allow-missing, which inserts a slate.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadProject, mediaDuration, readNarration, resolveDurations, sourceFor } from "./lib.mjs";
import { auditSources, describeProblem, formatAge, readProvenance } from "./provenance.mjs";

const here = import.meta.dirname;
// frames/ is beside lib/ (git-ignored); out/ is at the repo root.
const base = path.join(here, "..");
const argv = process.argv.slice(2);
const value = (name, fallback) => {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};
const flag = (name) => argv.includes(name);

const shotsPath = path.resolve(value("--shots", path.join(here, "shots.json")));
const frameDir = path.resolve(value("--frames", path.join(base, "frames", "masked")));
const outDir = path.resolve(value("--out", path.join(base, "..", "..", "out")));
const workDir = path.join(outDir, "work");
const ffmpeg = process.env.FFMPEG || "ffmpeg";
const allowMissing = flag("--allow-missing");
// Which capture mode this run is for ("sample" | "real"); provenance problems
// are fatal unless --allow-stale-frames deliberately reuses old or wrong-mode
// frames. Empty means standalone use: report sources, gate nothing.
const expectMode = value("--expect", "");
if (expectMode !== "" && expectMode !== "sample" && expectMode !== "real") {
  console.error(`error: --expect must be "sample" or "real", got "${expectMode}"`);
  process.exit(2);
}
const allowStaleFrames = flag("--allow-stale-frames");
// Burned-in subtitles only when shots.json settings.captions is "burn" (default "off").
let burn = false;

const { project, settings, shots } = loadProject(shotsPath);
burn = settings.captions === "burn" && !flag("--no-burn");
const { fps, width, height } = project;
const durations = resolveDurations(shots, settings, readNarration(outDir), (m) =>
  console.warn(`warn   ${m}`),
);

mkdirSync(workDir, { recursive: true });

const missing = shots.filter((shot) => !sourceFor(frameDir, shot.id));
if (missing.length > 0 && !allowMissing) {
  console.error("error: missing recordings or frames:");
  for (const shot of missing) console.error(`  ${shot.id}.mp4 or ${shot.id}.png`);
  console.error(
    `\nExpected in ${frameDir}. Record them, render the cards, or pass --allow-missing.`,
  );
  process.exit(1);
}
for (const shot of missing)
  console.warn(`warn   ${shot.id}: nothing recorded, inserting a slate (do not submit this cut)`);

// Provenance gate: a sample run must never assemble --real footage or an
// unprovenanced clip. mask.mjs carries frames/.provenance.json into the masked
// dir; without --expect (standalone use) sources are only described, not gated.
const provenance = readProvenance(frameDir);
const resolved = shots
  .map((shot) => ({ shot, source: sourceFor(frameDir, shot.id) }))
  .filter(({ source }) => source !== null);
const problems = auditSources(
  resolved.map(({ shot, source }) => ({ id: shot.id, file: source.file, kind: source.kind })),
  provenance,
  { expect: expectMode || null },
);
for (const problem of problems) {
  const demoted = problem.severity === "error" && allowStaleFrames;
  console.log(
    `${demoted ? "warn  " : problem.severity === "error" ? "error " : "warn  "} ${describeProblem(problem)}`,
  );
}
const errors = problems.filter((p) => p.severity === "error");
if (errors.length > 0 && !allowStaleFrames) {
  console.error(`\nerror: ${errors.length} shot source(s) failed the provenance check.`);
  console.error("       Delete the stale files from frames/ (and frames/masked/), re-record,");
  console.error("       or pass --allow-stale-frames to use them deliberately.");
  process.exit(1);
}

const fit = [
  `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos`,
  `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=0x0d0f13`,
  "setsar=1",
  `fps=${fps}`,
  "format=yuv420p",
].join(",");
const encode = [
  "-c:v",
  "libx264",
  "-preset",
  "veryfast",
  "-crf",
  "20",
  "-pix_fmt",
  "yuv420p",
  "-r",
  String(fps),
];

for (const shot of shots) {
  const seconds = durations.get(shot.id);
  const clip = path.join(workDir, `${shot.id}.mp4`);
  const source = sourceFor(frameDir, shot.id);
  const args = ["-hide_banner", "-loglevel", "error", "-y"];
  if (source?.kind === "video") {
    // Hold the last frame if the recording is shorter than the slot; cut it if longer.
    const short = Math.max(0, seconds - mediaDuration(source.file));
    args.push(
      "-i",
      source.file,
      "-an",
      "-vf",
      `${fit},tpad=stop_mode=clone:stop_duration=${short.toFixed(2)}`,
      "-t",
      String(seconds),
    );
  } else if (source?.kind === "image") {
    args.push(
      "-loop",
      "1",
      "-framerate",
      String(fps),
      "-i",
      source.file,
      "-t",
      String(seconds),
      "-vf",
      fit,
    );
  } else {
    args.push(
      "-f",
      "lavfi",
      "-i",
      `color=c=0x0d0f13:s=${width}x${height}:r=${fps}`,
      "-t",
      String(seconds),
    );
  }
  args.push(...encode, clip);
  execFileSync(ffmpeg, args, { stdio: "inherit" });
  let sourceDesc = "slate";
  if (source) {
    sourceDesc = path.relative(process.cwd(), source.file);
    if (source.kind === "video") {
      const entry = provenance[path.basename(source.file)];
      sourceDesc += entry
        ? ` [${entry.mode} recording, ${formatAge(entry.at)}]`
        : " [no provenance record]";
    }
  }
  console.log(`clip   ${shot.id}: ${seconds.toFixed(1)}s from ${sourceDesc}`);
}

writeFileSync(
  path.join(workDir, "concat.txt"),
  `${shots.map((s) => `file '${s.id}.mp4'`).join("\n")}\n`,
);
const silent = path.join(outDir, "video-silent.mp4");
execFileSync(
  ffmpeg,
  [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    "concat.txt",
    "-c",
    "copy",
    silent,
  ],
  {
    cwd: workDir,
    stdio: "inherit",
  },
);

const srtTime = (s) => {
  const ms = Math.round(s * 1000);
  const hh = String(Math.floor(ms / 3_600_000)).padStart(2, "0");
  const mm = String(Math.floor((ms % 3_600_000) / 60_000)).padStart(2, "0");
  const ss = String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0");
  return `${hh}:${mm}:${ss},${String(ms % 1000).padStart(3, "0")}`;
};

const cues = [];
const manifest = [];
let start = 0;
for (const shot of shots) {
  const seconds = durations.get(shot.id);
  manifest.push({ id: shot.id, start, duration: seconds });
  if (shot.caption) {
    cues.push({
      start: start + 0.2,
      end: start + Math.max(1.5, seconds - 0.3),
      text: shot.caption,
    });
  }
  start += seconds;
}
writeFileSync(
  path.join(outDir, "captions.srt"),
  cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join("\n"),
);

if (burn) {
  const burned = path.join(outDir, "video-burned.mp4");
  const style = [
    "FontName=DejaVu Sans",
    "FontSize=26",
    "PrimaryColour=&H00F5F7FA",
    "OutlineColour=&HA0000000",
    "BorderStyle=3",
    "Outline=1",
    "Shadow=0",
    "MarginV=42",
    "Alignment=2",
  ].join(",");
  execFileSync(
    ffmpeg,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      "video-silent.mp4",
      "-vf",
      `subtitles=captions.srt:force_style='${style}'`,
      "-an",
      ...encode,
      burned,
    ],
    { cwd: outDir, stdio: "inherit" },
  );
  rmSync(silent, { force: true });
  renameSync(burned, silent);
}

writeFileSync(
  path.join(outDir, "manifest.json"),
  `${JSON.stringify({ fps, width, height, totalSeconds: start, shots: manifest }, null, 2)}\n`,
);
const minutes = Math.floor(start / 60);
const secs = String(Math.round(start % 60)).padStart(2, "0");
console.log(
  `\nwrote ${path.relative(process.cwd(), silent)} — ${minutes}:${secs}, ${width}x${height}, ${fps} fps`,
);
if (!existsSync(path.join(outDir, "narration.json"))) {
  console.warn(
    "warn   durations were estimated; run pass2-audio.mjs --tts-only first for exact timing",
  );
}
