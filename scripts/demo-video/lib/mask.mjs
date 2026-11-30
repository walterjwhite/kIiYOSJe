#!/usr/bin/env node
/**
 * Mask sensitive regions on the captured frames and recordings, then check them.
 *
 *   node scripts/demo-video/lib/mask.mjs [--frames DIR] [--out DIR] [--check]
 *
 * Raw captures in frames/ are never modified: every PNG and recording (.mp4,
 * .mkv, .webm) is copied to frames/masked/ and the masks declared on its shot
 * in shots.json are applied there, plus settings.defaultMasks on every shot that
 * is not a card. A mask on a recording covers the region for the whole clip.
 * Pass 1 builds the video from the masked directory.
 *
 * A mask is a rectangle in source-image pixels:
 *
 *   "masks": [
 *     { "x": 40, "y": 120, "w": 420, "h": 30 },
 *     { "x": 40, "y": 160, "w": 420, "h": 30, "mode": "solid" }
 *   ]
 *
 * Blur is the default (radius 18, override with --radius). "solid" paints
 * black over the region instead, for anything that must not be readable even
 * as a silhouette.
 *
 * The email rule (settings.maskEmails, on by default; --no-email-mask turns it
 * off) OCRs every frame, and a frame every settings.emailSampleSeconds of each
 * recording, and blurs any word that looks like an email address, in that spot
 * and for those seconds (email-mask.mjs). It is a safety net: a real address
 * on screen means something outside the sample data was recorded, so find out
 * what before trusting the clip. A shot can opt out with "maskEmails": false —
 * the recorded shots all do, because the dedicated demo instance can only show
 * staged data and every sender is a reserved @example.test address; OCR noise
 * on UI chrome (a toggle switch reads as "name@domain") otherwise blurs
 * harmless content. --check is the real gate: it still fails if a real
 * address, phone number, or key survives into the masked output, and it
 * ignores matches on the fictitious example.test domain. A shot can list
 * pattern labels in "checkAllow" (e.g. ["phone"] for a metrics table whose
 * token counts and latencies OCR as phone-shaped digit runs).
 *
 * Only files named after a shot in shots.json are masked and checked; older
 * captures left in frames/ are listed as stale and skipped.
 *
 * --check OCRs the masked frames, and one frame per second of each recording
 * (--every N to change), with tesseract and exits 1 if it finds
 * something that still looks like an email address, a phone number, a card
 * number, an API key or a private key. --warn reports but never fails.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import {
  emailBoxes,
  enableFor,
  isFictitiousAddress,
  mergeTimed,
  splitByShot,
} from "./email-mask.mjs";
import { loadProject, VIDEO_EXTENSIONS } from "./lib.mjs";
import { auditSources, describeProblem, readProvenance, writeProvenance } from "./provenance.mjs";

const here = import.meta.dirname;
// frames/ is beside lib/ (git-ignored).
const base = path.join(here, "..");
const argv = process.argv.slice(2);
const value = (name, fallback) => {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};
const flag = (name) => argv.includes(name);

const shotsPath = path.resolve(value("--shots", path.join(here, "shots.json")));
const frameDir = path.resolve(value("--frames", path.join(base, "frames")));
const outDir = path.resolve(value("--out", path.join(base, "frames", "masked")));
const radius = Number(value("--radius", "18"));
const check = flag("--check");
const warnOnly = flag("--warn");
// Which capture mode this run is for; provenance problems are reported here and
// enforced again in pass1-video.mjs. Empty means standalone use: report nothing.
const expectMode = value("--expect", "");
if (expectMode !== "" && expectMode !== "sample" && expectMode !== "real") {
  console.error(`error: --expect must be "sample" or "real", got "${expectMode}"`);
  process.exit(2);
}
const ffmpeg = process.env.FFMPEG || "ffmpeg";
const ffprobe = process.env.FFPROBE || "ffprobe";

const { shots, settings } = loadProject(shotsPath);
const byId = new Map(shots.map((shot) => [shot.id, shot]));
const every = Number(value("--every", "1"));
const maskEmails = settings.maskEmails !== false && !flag("--no-email-mask");
const emailEvery = Number(settings.emailSampleSeconds ?? 0.5);
/** Media for the current shot list; anything else in the folder is reported once. */
function currentMedia(dir) {
  const names = readdirSync(dir)
    .filter((name) => !name.includes(".tmp."))
    .sort();
  const { current, stale } = splitByShot(names, [...byId.keys()]);
  if (stale.length > 0) {
    console.log(`stale  ${stale.join(", ")} (not in shots.json; skipped, safe to delete)`);
  }
  return current;
}
const isVideo = (name) => VIDEO_EXTENSIONS.some((e) => name.endsWith(e));
const idOf = (name) => name.replace(/\.(png|mp4|mkv|webm)$/, "");

function imageSize(file) {
  const out = execFileSync(
    ffprobe,
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height",
      "-of",
      "csv=p=0",
      file,
    ],
    { encoding: "utf8" },
  ).trim();
  const [width, height] = out.split(",").map(Number);
  return { width, height };
}

function filterFor(masks) {
  const parts = [];
  let input = "0:v";
  let output = "";
  masks.forEach((mask, index) => {
    const x = Math.round(mask.x);
    const y = Math.round(mask.y);
    const w = Math.round(mask.w);
    const h = Math.round(mask.h);
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) {
      throw new Error(`bad mask ${JSON.stringify(mask)}: x, y, w and h must be positive numbers`);
    }
    const tag = `v${index}`;
    const enable = enableFor(mask);
    // boxblur's radius must stay under half the region's shorter side on the
    // chroma planes too, which are half size in yuv420; two passes make up for
    // the smaller radius on short regions such as one line of text.
    const blur = Math.max(1, Math.min(radius, Math.floor((Math.min(w, h) / 2 - 1) / 2)));
    if (mask.mode === "solid") {
      const color =
        typeof mask.color === "string" ? mask.color.replace(/[^a-zA-Z0-9@#.]/g, "") : "black";
      parts.push(
        `[${input}]drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=${color}@1:t=fill${enable}[${tag}]`,
      );
    } else {
      parts.push(`[${input}]split=2[base${index}][crop${index}]`);
      parts.push(`[crop${index}]crop=${w}:${h}:${x}:${y},boxblur=${blur}:2[blur${index}]`);
      parts.push(`[base${index}][blur${index}]overlay=${x}:${y}${enable}[${tag}]`);
    }
    input = tag;
    output = tag;
  });
  return { filter: parts.join(";"), output };
}

function ocrTsv(file) {
  return execFileSync("tesseract", [file, "stdout", "tsv"], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  });
}

function requireTesseract(why) {
  try {
    execFileSync("tesseract", ["--version"], { stdio: "ignore" });
  } catch {
    console.error(`error: tesseract not found; it is needed ${why}.`);
    console.error("       install it (nix shell nixpkgs#tesseract) or use demo-video-env");
    process.exit(1);
  }
}

/** Timed blur regions over every email address OCR finds in a frame or recording. */
function emailMasks(source) {
  const { width, height } = imageSize(source);
  if (!isVideo(source))
    return emailBoxes(ocrTsv(source), { width, height, skip: isFictitiousAddress });
  const dir = path.join(outDir, ".email", idOf(path.basename(source)));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execFileSync(
    ffmpeg,
    ["-hide_banner", "-loglevel", "error", "-y", "-i", source, "-vf", `fps=1/${emailEvery}`].concat(
      [path.join(dir, "%05d.png")],
    ),
    { stdio: "inherit" },
  );
  const samples = readdirSync(dir)
    .sort()
    .map((name) => ({
      t: (Number(name.slice(0, 5)) - 1) * emailEvery,
      boxes: emailBoxes(ocrTsv(path.join(dir, name)), {
        width,
        height,
        skip: isFictitiousAddress,
      }),
    }));
  rmSync(dir, { recursive: true, force: true });
  return mergeTimed(samples, { margin: emailEvery * 1.5 });
}

function maskFrame(source, target, masks) {
  const { width, height } = imageSize(source);
  for (const mask of masks) {
    if (mask.x < 0 || mask.y < 0 || mask.x + mask.w > width || mask.y + mask.h > height) {
      console.warn(
        `warn   ${path.basename(source)}: mask ${JSON.stringify(mask)} is outside ${width}x${height}`,
      );
    }
  }
  const { filter, output } = filterFor(masks);
  const video = isVideo(source);
  const temporary = `${target}.tmp${path.extname(target)}`;
  execFileSync(
    ffmpeg,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      source,
      "-filter_complex",
      filter,
      "-map",
      `[${output}]`,
      ...(video
        ? ["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18"]
        : ["-frames:v", "1"]),
      temporary,
    ],
    { stdio: "inherit" },
  );
  rmSync(target, { force: true });
  renameSync(temporary, target);
}

if (check) {
  if (!existsSync(outDir)) {
    console.error(`error: ${outDir} does not exist — run without --check first`);
    process.exit(1);
  }
  requireTesseract("for --check");

  const patterns = [
    { label: "email", regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi },
    { label: "phone", regex: /\+?\d[\d ()-]{7,}\d/g },
    { label: "card-like number", regex: /\b(?:\d[ -]?){13,19}\b/g },
    {
      label: "api key",
      regex:
        /\b(?:sk|rk)-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[baprs]-[A-Za-z0-9-]{10,}/g,
    },
    { label: "private key", regex: /BEGIN [A-Z ]*PRIVATE KEY/g },
  ];

  const media = currentMedia(outDir);
  if (media.length === 0) {
    console.error(`error: no masked frames in ${outDir} — run mask.mjs without --check first`);
    process.exit(1);
  }
  // A recording is checked one frame every N seconds, so a value on screen for
  // only part of a clip is still read.
  const sampleDir = path.join(outDir, ".ocr");
  rmSync(sampleDir, { recursive: true, force: true });
  mkdirSync(sampleDir, { recursive: true });
  const frames = [];
  for (const name of media) {
    if (!isVideo(name)) {
      frames.push({ label: name, file: path.join(outDir, name) });
      continue;
    }
    const pattern = path.join(sampleDir, `${idOf(name)}-%04d.png`);
    execFileSync(
      ffmpeg,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        path.join(outDir, name),
        "-vf",
        `fps=1/${every}`,
        pattern,
      ],
      {
        stdio: "inherit",
      },
    );
    for (const sampled of readdirSync(sampleDir)
      .filter((f) => f.startsWith(`${idOf(name)}-`))
      .sort()) {
      const second = Number(sampled.match(/-(\d+)\.png$/)?.[1] ?? 1) * every - every;
      frames.push({ label: `${name} @${second}s`, file: path.join(sampleDir, sampled) });
    }
  }
  const debug = flag("--debug");
  const hits = [];
  for (const { label: name, file } of frames) {
    const text = execFileSync("tesseract", [file, "stdout"], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    for (const pattern of patterns) {
      const matches = text.match(pattern.regex) ?? [];
      if (debug) console.log(`debug  ${name}: ${pattern.label} -> ${JSON.stringify(matches)}`);
      for (const match of matches) {
        // A phone-shaped run is only interesting if it has enough digits for a
        // real number; this keeps dates and short figures out of the report.
        if (pattern.label === "phone") {
          const digits = match.replace(/\D/g, "");
          if (digits.length < 9 || digits.length > 15) continue;
        }
        // Reserved example.test addresses are staged demo data, not a leak.
        if (pattern.label === "email" && isFictitiousAddress(match)) continue;
        // A shot can exempt a pattern label it legitimately trips (metrics
        // tables, ids) — everything else is still reported.
        const shotId = idOf(name.split(" @")[0]);
        if (byId.get(shotId)?.checkAllow?.includes(pattern.label)) continue;
        hits.push({ frame: name, label: pattern.label, match });
      }
    }
  }

  rmSync(sampleDir, { recursive: true, force: true });
  if (hits.length === 0) {
    console.log(`clean  ${frames.length} frames, no PII patterns found by OCR`);
    process.exit(0);
  }
  for (const hit of hits) {
    console.log(`LEAK   ${hit.frame}: ${hit.label}: ${hit.match}`);
  }
  console.log(
    `\n${hits.length} hit(s). Find out why it was on screen, then re-record the shot or add masks in shots.json, and rerun.`,
  );
  process.exit(warnOnly ? 0 : 1);
}

mkdirSync(frameDir, { recursive: true });
if (path.resolve(outDir) !== path.resolve(frameDir)) {
  mkdirSync(outDir, { recursive: true });
}

const frames = currentMedia(frameDir);
if (maskEmails) requireTesseract("for the email rule (or pass --no-email-mask)");
if (frames.length === 0) {
  console.error(`error: no frames or recordings in ${frameDir}; record or build the cards first`);
  process.exit(1);
}

let masked = 0;
for (const name of frames) {
  const id = idOf(name);
  const source = path.join(frameDir, name);
  const target = path.join(outDir, name);
  if (path.resolve(source) === path.resolve(target)) {
    console.error("error: --out must differ from --frames (raw captures are kept unmasked)");
    process.exit(1);
  }
  const shot = byId.get(id);
  const masks = [...(shot?.card ? [] : (settings.defaultMasks ?? [])), ...(shot?.masks ?? [])];
  const emails = maskEmails && !shot?.card && shot?.maskEmails !== false ? emailMasks(source) : [];
  if (emails.length > 0) {
    console.log(`email  ${name}: ${emails.length} address region(s) blurred`);
    masks.push(...emails);
  }
  if (masks.length === 0) {
    copyFileSync(source, target);
    continue;
  }
  maskFrame(source, target, masks);
  masked += 1;
  console.log(`mask   ${name} (${masks.length} region${masks.length === 1 ? "" : "s"})`);
}

// Carry the provenance sidecar into the masked dir so pass 1 can audit the
// resolved sources, and say out loud when a file's provenance does not match
// the run's mode (a --real clip in a sample run is the leak this guards).
const incoming = readProvenance(frameDir);
const carried = {};
for (const name of frames) {
  if (incoming[name]) carried[name] = incoming[name];
}
writeProvenance(outDir, carried);
if (expectMode !== "") {
  const problems = auditSources(
    frames.map((name) => ({
      id: idOf(name),
      file: path.join(outDir, name),
      kind: isVideo(name) ? "video" : "image",
    })),
    carried,
    { expect: expectMode },
  );
  for (const problem of problems) console.log(`warn   ${describeProblem(problem)}`);
}

console.log(`\n${frames.length} frames in ${outDir}; ${masked} masked`);
