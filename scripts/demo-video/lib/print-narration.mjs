#!/usr/bin/env node
// Prints the narration from shots.json, shot by shot, for a person or a video
// tool that needs the script as text. shots.json is the one copy of the
// narration; DEMO_VIDEO.md deliberately does not repeat it.
//
//   node scripts/demo-video/lib/print-narration.mjs            # plain text
//   node scripts/demo-video/lib/print-narration.mjs --words    # with word counts
//   --include-pending also prints shots that have no recording yet (lib.mjs
//   leaves them out of the cut, so they are not part of the spoken script).

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { shots } = JSON.parse(readFileSync(join(here, "shots.json"), "utf8"));
const showWords = process.argv.includes("--words");
const includePending = process.argv.includes("--include-pending");

let total = 0;
for (const shot of shots) {
  if (shot.pending && !includePending) continue;
  const text = String(shot.narration ?? "").trim();
  if (!text) continue;
  const words = text.split(/\s+/).length;
  total += words;
  console.log(`${shot.id}${showWords ? `  (${words} words)` : ""}`);
  console.log(`${text}\n`);
}
if (showWords)
  console.log(`Total: ${total} words (about ${(total / 140).toFixed(1)} minutes at 140 wpm)`);
