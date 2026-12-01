/**
 * Shared helpers for the demo video scripts: the project file, shot timing, and
 * media files. No dependencies beyond Node built-ins and ffprobe.
 *
 * Timing lives at the top of shots.json under "settings":
 *   leadInSeconds   silence on a new screen before the narration starts
 *   gapSeconds      silence after the narration before the next screen
 *   minShotSeconds  shortest a shot may be
 * A shot with "duration": "auto" lasts leadIn + its narration + gap. A number
 * fixes it. Narration lengths come from out/narration.json, which
 * `pass2-audio.mjs --tts-only` writes.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const DEFAULT_SETTINGS = {
  leadInSeconds: 0.3,
  gapSeconds: 0.6,
  minShotSeconds: 3,
  voice: { engine: "piper", piperVoice: "en_US-joe-medium", command: "", sample: "" },
  defaultMasks: [],
  // "off": no subtitles in the video (captions.srt is still written beside it);
  // "track": a subtitle track players can turn on; "burn": drawn into the picture.
  captions: "off",
  // Blur anything OCR reads as an email address (mask.mjs, email-mask.mjs).
  maskEmails: true,
  // How often a recording is OCR'd for the email rule, in seconds.
  emailSampleSeconds: 0.5,
};

/** Speaking rate used to estimate a shot before any narration has been rendered. */
const WORDS_PER_SECOND = 2.5;

export function loadProject(shotsPath) {
  const project = JSON.parse(readFileSync(shotsPath, "utf8"));
  const settings = {
    ...DEFAULT_SETTINGS,
    ...(project.settings ?? {}),
    voice: { ...DEFAULT_SETTINGS.voice, ...(project.settings?.voice ?? {}) },
  };
  // A shot with a "pending" reason has no recording yet. It stays in shots.json
  // so the beat is not lost, but it is not in the cut: the video must not
  // narrate a screen nobody has filmed.
  const all = project.shots;
  const pending = all.filter((shot) => typeof shot.pending === "string" && shot.pending.length > 0);
  const shots = all.filter((shot) => !pending.includes(shot));
  for (const shot of pending) console.warn(`pending ${shot.id}: not in this cut — ${shot.pending}`);
  return { project, settings, shots, pending };
}

/** Seconds of speech per shot id, or {} when narration has not been rendered yet. */
export function readNarration(outDir) {
  const file = path.join(outDir, "narration.json");
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

const round = (seconds) => Math.round(seconds * 100) / 100;

/**
 * The length of every shot. "auto" uses the rendered narration, or an estimate
 * from the word count when there is none yet (and says so).
 */
export function resolveDurations(shots, settings, narration, warn = () => {}) {
  const out = new Map();
  for (const shot of shots) {
    if (typeof shot.duration === "number") {
      out.set(shot.id, shot.duration);
      continue;
    }
    let spoken = narration[shot.id];
    if (typeof spoken !== "number") {
      const words = (shot.narration ?? "").trim().split(/\s+/).filter(Boolean).length;
      spoken = words / WORDS_PER_SECOND;
      if (words > 0) warn(`${shot.id}: no rendered narration yet, estimating ${round(spoken)}s`);
    }
    const total = settings.leadInSeconds + spoken + settings.gapSeconds;
    out.set(shot.id, round(Math.max(settings.minShotSeconds, total)));
  }
  return out;
}

export function mediaDuration(file, ffprobe = process.env.FFPROBE || "ffprobe") {
  return Number(
    execFileSync(
      ffprobe,
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file],
      { encoding: "utf8" },
    ).trim(),
  );
}

export const VIDEO_EXTENSIONS = [".mp4", ".mkv", ".webm"];

/** The source for a shot: a recorded clip if there is one, else a still. */
export function sourceFor(dir, id) {
  for (const ext of VIDEO_EXTENSIONS) {
    const file = path.join(dir, `${id}${ext}`);
    if (existsSync(file)) return { file, kind: "video" };
  }
  const still = path.join(dir, `${id}.png`);
  if (existsSync(still)) return { file: still, kind: "image" };
  return null;
}
