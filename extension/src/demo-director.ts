/**
 * The demo director: plays a shot of the demo video inside the editor, so the
 * recording shows a cursor moving to each element, a highlight, and the real
 * click or drag (same code paths as a person's), with animations intact.
 *
 * "mind: Demo Director On" starts watching `demo-director.json` beside the API
 * token (mode 600). The recorder (scripts/demo-video/lib/record-vscode.sh)
 * writes one message per shot; each new `seq` plays once and is acknowledged in
 * `demo-director.ack`, so the recorder stops instead of filming an idle window
 * when the director never turned on. The message is checked
 * in demo-director-core.ts. Page steps go to the panel in front; the page draws
 * the cursor and refuses to click anything that approves or sends. "Off" stops
 * watching and points the extension back at its usual server.
 *
 * Off by default, and only for the window it was turned on in.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { setServerOverride, tokenDir } from "./api-client.js";
import { ackMessage, type ControlMessage, parseControl, type Step } from "./demo-director-core.js";
import { liveEvents } from "./live-events.js";
import { SectionPanel } from "./webview-base.js";

const POLL_MS = 200;

let watching: string | undefined;
let poller: ReturnType<typeof setInterval> | undefined;
let lastSeq = -1;
const timers: ReturnType<typeof setTimeout>[] = [];

export function directorFile(): string {
  return path.join(tokenDir(), "demo-director.json");
}

export function startDirector(): void {
  if (watching) return;
  const file = directorFile();
  watching = file;
  lastSeq = -1;
  // A plain timer, not fs.watchFile: watchFile takes its first reading
  // asynchronously, so a file written in that moment would never be seen.
  // `seq` keeps a shot from playing twice.
  poller = setInterval(() => read(file), POLL_MS);
  read(file);
  vscode.window.setStatusBarMessage("mind: demo director on", 3000);
}

export function stopDirector(): void {
  if (poller) clearInterval(poller);
  poller = undefined;
  watching = undefined;
  for (const t of timers.splice(0)) clearTimeout(t);
  setServerOverride(undefined);
  liveEvents.restart();
}

function read(file: string): void {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return;
  }
  const message = parseControl(text);
  if (!message || message.seq === lastSeq) return;
  lastSeq = message.seq;
  play(message);
  acknowledge(message.seq);
}

/** Tells the recorder this shot started; it refuses to record without it. */
function acknowledge(seq: number): void {
  const file = path.join(tokenDir(), "demo-director.ack");
  try {
    fs.writeFileSync(`${file}.tmp`, ackMessage(seq), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  } catch {
    // The recorder times out and says why; nothing to do here.
  }
}

/** Runs the shot's steps at their times, from now. */
export function play(message: ControlMessage): void {
  for (const t of timers.splice(0)) clearTimeout(t);
  if (message.serverUrl) {
    setServerOverride(message.serverUrl);
    liveEvents.restart();
  }
  for (const step of message.steps) {
    timers.push(setTimeout(() => void run(step), step.at * 1000));
  }
}

async function run(step: Step): Promise<void> {
  switch (step.do) {
    case "command":
      await vscode.commands.executeCommand(step.command);
      return;
    case "stage":
    case "wait":
      return;
    default:
      SectionPanel.front()?.demo(step);
  }
}
