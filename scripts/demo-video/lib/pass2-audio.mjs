#!/usr/bin/env node
/**
 * Pass 2: narration -> audio -> muxed video.
 *
 *   node scripts/demo-video/lib/pass2-audio.mjs --tts-only      # render speech, write out/narration.json
 *   node scripts/demo-video/lib/pass2-audio.mjs [--trim]        # fit to pass 1's slots and mux
 *        [--engine piper|espeak|command] [--voice NAME] [--download-voice] [--music FILE]
 *
 * Run --tts-only first: it renders one clip per shot and records how long each
 * is, so shots with "duration": "auto" are exactly as long as their narration
 * plus the lead-in and gap in shots.json "settings". Pass 1 reads that file; then
 * this script, run without --tts-only, places each clip after the lead-in, pads
 * it to its slot, normalises to -16 LUFS, and muxes it onto pass 1's video.
 *
 * Voice engines (shots.json settings.voice, or flags):
 *   piper    a local Piper voice; --download-voice fetches settings.voice.piperVoice
 *   espeak   espeak-ng, intelligible but robotic; for timing drafts
 *   command  any program: reads the text on stdin, writes a WAV to $OUT, and gets
 *            the voice sample in $SAMPLE. Use it for a cloned voice (say-clone.py).
 * Speech is cached by text and voice, so changing one line re-renders one clip.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadProject, mediaDuration } from "./lib.mjs";

const here = import.meta.dirname;
// models/ is beside lib/ (git-ignored); out/ is at the repo root.
const base = path.join(here, "..");
const argv = process.argv.slice(2);
const value = (name, fallback) => {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};
const flag = (name) => argv.includes(name);

const shotsPath = path.resolve(value("--shots", path.join(here, "shots.json")));
const { shots, settings } = loadProject(shotsPath);
const outDir = path.resolve(value("--out", path.join(base, "..", "..", "out")));
const ttsDir = path.join(outDir, "work", "tts");
const video = path.resolve(value("--video", path.join(outDir, "video-silent.mp4")));
const captions = path.resolve(value("--captions", path.join(outDir, "captions.srt")));
const manifestPath = path.join(outDir, "manifest.json");
const music = value("--music", "");
const trim = flag("--trim");
const ttsOnly = flag("--tts-only");
const ffmpeg = process.env.FFMPEG || "ffmpeg";

const voice = value("--voice", process.env.PIPER_VOICE || settings.voice.piperVoice);
const model = path.resolve(
  value("--model", process.env.PIPER_MODEL || path.join(base, "models", `${voice}.onnx`)),
);
const command = value("--command", process.env.MIND_TTS_COMMAND || settings.voice.command);
const sample = settings.voice.sample ? path.resolve(base, settings.voice.sample) : "";

mkdirSync(ttsDir, { recursive: true });

function has(binary) {
  try {
    execFileSync(binary, ["--version"], { stdio: "ignore" });
    return true;
  } catch (err) {
    // Installed but unhappy with --version is still installed; only ENOENT
    // means the binary is not on PATH. piper exits non-zero here.
    return err?.code !== "ENOENT";
  }
}

if (flag("--download-voice")) {
  // en_US-joe-medium -> en / en_US / joe / medium
  const [locale, name, quality] = voice.split("-");
  const [family] = locale.split("_");
  const url = `https://huggingface.co/rhasspy/piper-voices/resolve/main/${family}/${locale}/${name}/${quality}/${voice}`;
  mkdirSync(path.dirname(model), { recursive: true });
  for (const suffix of [".onnx", ".onnx.json"]) {
    const target = suffix === ".onnx" ? model : `${model}.json`;
    if (existsSync(target)) continue;
    console.log(`fetch  ${url}${suffix}`);
    execFileSync(
      "curl",
      ["-fL", "--retry", "3", "--create-dirs", "-o", target, `${url}${suffix}`],
      {
        stdio: "inherit",
      },
    );
  }
}

let engine = value("--engine", settings.voice.engine || "piper");
if (engine === "auto") engine = existsSync(model) ? "piper" : "espeak";
if (engine === "piper") {
  if (!existsSync(model)) {
    console.error(`error: piper voice ${voice} not found at ${model}`);
    console.error("       run with --download-voice, or --engine espeak for a rough draft");
    process.exit(1);
  }
  if (!has("piper")) {
    console.error("error: piper not on PATH (nix shell nixpkgs#piper-tts)");
    process.exit(1);
  }
} else if (engine === "espeak") {
  console.warn("warn   espeak-ng voice: fine for timing, not for submission");
  if (!has("espeak-ng")) {
    console.error("error: espeak-ng not on PATH (nix shell nixpkgs#espeak-ng)");
    process.exit(1);
  }
} else if (engine === "command") {
  if (!command) {
    console.error("error: engine command needs settings.voice.command (or --command)");
    process.exit(1);
  }
  if (sample && !existsSync(sample)) {
    console.error(`error: voice sample ${sample} not found`);
    process.exit(1);
  }
  // A recording of someone's voice must never be committed. Inside the repo it has
  // to be in an ignored place such as scripts/demo-video/models/.
  if (sample) {
    try {
      execFileSync("git", ["check-ignore", "-q", sample], { cwd: here, stdio: "ignore" });
    } catch (err) {
      // Exit 1: inside the repo and not ignored. Exit 128: outside any repo, which is fine.
      if (err?.status === 1) {
        console.error(`error: voice sample ${sample} is inside the repository and not ignored.`);
        console.error(
          "       Move it to scripts/demo-video/models/ (ignored) or outside the repo.",
        );
        process.exit(1);
      }
    }
  }
} else {
  console.error(`error: unknown engine ${engine}; use piper, espeak, or command`);
  process.exit(1);
}

const voiceKey =
  engine === "piper"
    ? `piper:${voice}`
    : engine === "command"
      ? `command:${command}:${sample}`
      : "espeak";

function speak(text, file) {
  if (engine === "piper") {
    execFileSync("piper", ["--model", model, "--output_file", file], {
      input: `${text}\n`,
      stdio: ["pipe", "ignore", "inherit"],
    });
  } else if (engine === "espeak") {
    execFileSync("espeak-ng", ["-v", "en-gb", "-s", "165", "-w", file, text], { stdio: "inherit" });
  } else {
    // The command is the operator's own configuration from shots.json, run by sh
    // so it can carry arguments. The text goes in on stdin, never on the command line.
    execFileSync("sh", ["-c", command], {
      input: text,
      env: { ...process.env, OUT: file, SAMPLE: sample },
      stdio: ["pipe", "inherit", "inherit"],
    });
    if (!existsSync(file)) throw new Error(`voice command wrote nothing to ${file}`);
  }
}

/** Render one shot's narration, reusing a cached clip when text and voice are unchanged. */
function render(shot) {
  const text = (shot.narration ?? "").trim();
  if (!text) return null;
  const key = createHash("sha256").update(`${voiceKey}\n${text}`).digest("hex").slice(0, 16);
  const cached = path.join(ttsDir, `cache-${key}.wav`);
  if (!existsSync(cached)) {
    speak(text, path.join(ttsDir, `cache-${key}.tmp.wav`));
    copyFileSync(path.join(ttsDir, `cache-${key}.tmp.wav`), cached);
  }
  const raw = path.join(ttsDir, `${shot.id}.raw.wav`);
  copyFileSync(cached, raw);
  return raw;
}

// ── --tts-only: render and measure ────────────────────────────────────────────
if (ttsOnly) {
  const lengths = {};
  for (const shot of shots) {
    const raw = render(shot);
    lengths[shot.id] = raw ? Math.round(mediaDuration(raw) * 100) / 100 : 0;
    console.log(`speech ${shot.id}: ${lengths[shot.id].toFixed(1)}s`);
  }
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "narration.json"), `${JSON.stringify(lengths, null, 2)}\n`);
  const total = Object.values(lengths).reduce((a, b) => a + b, 0);
  console.log(`\nwrote out/narration.json — ${total.toFixed(1)}s of speech, voice ${voiceKey}`);
  process.exit(0);
}

// ── full pass: fit to pass 1's slots and mux ──────────────────────────────────
for (const [file, what] of [
  [video, "the silent video"],
  [captions, "captions.srt"],
  [manifestPath, "manifest.json"],
]) {
  if (!existsSync(file)) {
    console.error(`error: ${what} not found at ${file} — run pass1-video.mjs first`);
    process.exit(1);
  }
}
const slots = new Map(
  JSON.parse(readFileSync(manifestPath, "utf8")).shots.map((s) => [s.id, s.duration]),
);

const leadMs = Math.round(settings.leadInSeconds * 1000);
const overruns = [];
for (const shot of shots) {
  const slot = slots.get(shot.id);
  if (typeof slot !== "number") {
    console.error(`error: ${shot.id} is not in manifest.json — rerun pass1-video.mjs`);
    process.exit(1);
  }
  const raw = render(shot);
  const fitted = path.join(ttsDir, `${shot.id}.wav`);
  const base = ["-y", "-loglevel", "error"];
  if (!raw) {
    execFileSync(ffmpeg, [
      ...base,
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=48000:cl=stereo",
      "-t",
      String(slot),
      "-c:a",
      "pcm_s16le",
      fitted,
    ]);
    continue;
  }
  const spoken = mediaDuration(raw) + settings.leadInSeconds;
  if (spoken > slot + 0.15) overruns.push({ id: shot.id, spoken, slot });
  execFileSync(
    ffmpeg,
    [
      ...base,
      "-i",
      raw,
      "-af",
      `aresample=48000,aformat=channel_layouts=stereo,adelay=${leadMs}|${leadMs},apad`,
      "-t",
      String(slot),
      "-ar",
      "48000",
      "-ac",
      "2",
      "-c:a",
      "pcm_s16le",
      fitted,
    ],
    { stdio: "inherit" },
  );
}

if (overruns.length > 0 && !trim) {
  console.error("\nerror: narration does not fit its slot:");
  for (const o of overruns) {
    console.error(
      `  ${o.id}: ${o.spoken.toFixed(1)}s in a ${o.slot}s slot (+${(o.spoken - o.slot).toFixed(1)}s)`,
    );
  }
  console.error('\nUse "duration": "auto", trim words, or pass --trim to cut the ends.');
  process.exit(1);
}

writeFileSync(
  path.join(ttsDir, "concat.txt"),
  `${shots.map((s) => `file '${s.id}.wav'`).join("\n")}\n`,
);
const narration = path.join(outDir, "narration.wav");
execFileSync(
  ffmpeg,
  [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    "concat.txt",
    "-c",
    "copy",
    narration,
  ],
  {
    cwd: ttsDir,
    stdio: "inherit",
  },
);

const audio = path.join(outDir, "audio.wav");
const normalise = "loudnorm=I=-16:TP=-1.5:LRA=11";
const mix = music
  ? [
      "-i",
      narration,
      "-stream_loop",
      "-1",
      "-i",
      music,
      "-filter_complex",
      `[1:a]volume=0.07[bg];[0:a][bg]amix=inputs=2:duration=first:dropout_transition=0,${normalise}[a]`,
      "-map",
      "[a]",
    ]
  : ["-i", narration, "-af", normalise];
execFileSync(
  ffmpeg,
  ["-y", "-loglevel", "error", ...mix, "-ar", "48000", "-c:a", "pcm_s16le", audio],
  { stdio: "inherit" },
);

const final = path.join(outDir, "demo.mp4");
execFileSync(
  ffmpeg,
  [
    "-y",
    "-loglevel",
    "error",
    "-i",
    video,
    "-i",
    audio,
    // A subtitle track only when shots.json settings.captions is "track".
    ...(settings.captions === "track" ? ["-i", captions] : []),
    "-map",
    "0:v",
    "-map",
    "1:a",
    ...(settings.captions === "track" ? ["-map", "2:s"] : []),
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    ...(settings.captions === "track"
      ? ["-c:s", "mov_text", "-metadata:s:s:0", "language=eng"]
      : []),
    "-movflags",
    "+faststart",
    final,
  ],
  { stdio: "inherit" },
);

const videoSeconds = mediaDuration(video);
const finalSeconds = mediaDuration(final);
console.log(
  `\nwrote ${path.relative(process.cwd(), final)} — ${finalSeconds.toFixed(1)}s, voice ${voiceKey}`,
);
if (Math.abs(finalSeconds - videoSeconds) > 0.25) {
  console.warn(
    `warn   final ${finalSeconds.toFixed(1)}s differs from the silent cut ${videoSeconds.toFixed(1)}s`,
  );
}
