# Demo video pipeline

Two commands, one per way of filming VS Code:

```bash
./scripts/demo-video/make-sample-video.sh       # a throwaway VS Code on the seeded demo database
./scripts/demo-video/make-my-vscode-video.sh    # your own VS Code, in presentation mode
```

Both take the same options (`--help`) and write `out/demo.mp4` at the repo root.

The video opens with a 30-second pitch over the title card, then shows each
feature live. With `make-my-vscode-video.sh`, your own VS Code is pointed at the
**sample database** on a second server (port 8788, `MIND_DEMO_PORT` to move it),
so your own server keeps running and none of your data is on screen.
`stage-demo.mjs` sets the scene first (goals, one in focus, filed newsletters, a
waiting suggestion) and adds an urgent signal and a model call on cue. It
refuses any database not named `demo.db`.

Each shot in `shots.json` has `steps`, played by mind's **demo director** inside
the editor: a drawn cursor glides to an element, highlights it, then clicks or
drags it for real, through the same code a person's click uses, so animations
are the real ones. Steps are timed in seconds from the start of the shot,
against its narration:

```json
{ "at": 3.6, "do": "highlight", "target": { "selector": ".goals-col" }, "seconds": 2.2 }
{ "at": 1.8, "do": "drag", "from": { "selector": "#queue-list .queue-item" },
  "to": { "selector": ".goal-card", "text": "Hire a platform engineer" } }
{ "at": 7.6, "do": "stage", "what": "urgent" }
```

`do` is `command` (mind's own commands only), `point`, `highlight`, `click`,
`hover`, `drag`, `scroll`, `wait`, or `stage`. The director never clicks
anything that approves or sends; a step that tries only highlights it. The real
pointer is hidden while recording. Subtitles are off (`settings.captions`:
`off`, `track`, or `burn`); `captions.srt` is still written beside the video.
Everything else is in `lib/`: the scripts, `shots.json` (pace, voice, shots),
the cards, `shell.nix`, and the nightly workflow. `frames/`, `models/`, and
`work/` beside `lib/` are generated and git-ignored; `frames/` can hold real
screenshots until they are masked.

Produces the submission video from **real recordings** of the running app:
pass 1 assembles a silent, captioned video; pass 2 adds the voiceover and muxes
it. Nothing about the UI is redrawn. VS Code shots are screen recordings, so
animations, transitions, and hover effects are kept; the only stills are the two
typographic cards (`title`, `overview`), rendered from HTML, and any frame you
capture by hand.

## The three things you will adjust

**Pace.** At the top of `shots.json`, under `settings`:

| Setting          | Default | Meaning                                             |
| ---------------- | ------- | --------------------------------------------------- |
| `leadInSeconds`  | 0.3     | silence on a new screen before the narration starts |
| `gapSeconds`     | 0.6     | silence after the narration before the next screen  |
| `minShotSeconds` | 3       | shortest a shot may be                              |

Every shot has `"duration": "auto"`: it lasts lead-in + its spoken narration +
gap, measured from the rendered voice, so there is no dead air to trim. Put a
number on a shot to fix its length. The recording's own delays (keystrokes,
palette, pre-roll) are a block at the top of `record-vscode.sh`.

**Where the VS Code footage comes from.**

- `--real`: your own VS Code, with your profile, extensions, and server
  connection. `record-vscode.sh` opens a new window, turns on mind's
  **presentation mode** in it, and records each shot. Presentation mode
  replaces real content in every mind panel with stand-ins: people become
  `person-1@example.test`, subjects, bodies, goal titles, and prompts become
  neutral filler of the same length, account labels and home paths are
  replaced, and addresses, phone numbers, URLs, and tokens are removed from any
  other text. The same person keeps one alias on every screen. Audio playback is
  off in that mode (it would read real text). It is in memory only and turns off
  when the window closes. Run it yourself from the command palette with
  "mind: Presentation Mode On" to check what will be shown.
- default: a throwaway VS Code against the seeded demo database
  (`capture-vscode.sh`, screenshots).

**The voice.** `settings.voice` in `shots.json`. See [Voice](#voice).

It is deliberately dependency-free on the Node side: JSON parsing, filtering
and process orchestration use Node 24 built-ins, and every media operation is
ffmpeg. No npm package is added.

## What it needs

| Tool                                 | Used for                                       |
| ------------------------------------ | ---------------------------------------------- |
| `ffmpeg` / `ffprobe`                 | masking, assembly, probing, audio mix, mux     |
| `chromium`                           | rendering the two cards to PNG                 |
| `tesseract`                          | the OCR gate that fails on leaked PII          |
| `espeak-ng`                          | fallback voice (rough; for timing only)        |
| `piper-tts`                          | the submission voice (large closure, ~1.8 GiB) |
| `xdotool`, `maim`, `Xvfb`, `openbox` | real VS Code captures; `--xvfb` for headless   |
| `dejavu_fonts`                       | subtitle/card fonts                            |

On NixOS:

```bash
nix-shell scripts/demo-video/lib/shell.nix
```

or, without the shell file:

```bash
nix shell nixpkgs#ffmpeg nixpkgs#chromium nixpkgs#tesseract nixpkgs#espeak-ng \
  nixpkgs#xdotool nixpkgs#maim nixpkgs#xvfb nixpkgs#openbox \
  nixpkgs#dejavu_fonts
nix shell nixpkgs#piper-tts        # optional, large
```

## Recording your own VS Code

```bash
bash scripts/build-extension.sh                    # presentation mode needs the current extension
node scripts/demo-video/lib/pass2-audio.mjs --tts-only --download-voice   # sets each shot's length
bash scripts/demo-video/lib/record-vscode.sh           # all shots; or name one: ... 04-queue
node scripts/demo-video/lib/mask.mjs && node scripts/demo-video/lib/mask.mjs --check
```

or all of it: `./scripts/demo-video/make-my-vscode-video.sh`.

- Backends: Sway (`swaymsg`, `wtype`, `wf-recorder`) or X11 (`xdotool`, ffmpeg
  `x11grab`), picked automatically. Other Wayland compositors are not supported.
- The script refuses to start if the installed mind extension has no
  presentation mode, because an older one would show real data.
- `05-details` and `06-approve` need a click inside a panel. The script stops,
  tells you what to do, and records while you do it. `--no-manual` skips them.
- It does not change VS Code itself: title bar, status bar, accounts, and other
  extensions appear as they are. The window opens with no folder. Put anything
  else that must not show in `settings.defaultMasks` (pixel rectangles on every
  recorded clip), and `mask.mjs --check` OCRs one frame per second of every clip.
- Desktop notifications are drawn over every window, so a mail pop-up lands in
  the clip with its real address and subject. The recorder pauses them for the
  run (mako's `do-not-disturb` mode, dunst, or swaync) and refuses when it
  cannot, unless you pass `--allow-notifications`. mako needs the mode in its
  config:

  ```ini
  [mode=do-not-disturb]
  invisible=1
  ```

- The recorder waits for the demo director to confirm each shot
  (`demo-director.ack` beside the token). If the director never turned on (the
  palette command did not reach the window), or the VS Code window leaves the
  screen mid-take (Sway only: another window or a workspace switch), the take
  is deleted and the run stops instead of recording an idle or wrong window.
- Ids stay real, because panels send them back to the server. A Direction id
  such as `work/alice` is shown as is: rename it or mask it.
- The window is made floating at 1920x1080 (logical). A smaller screen clips it;
  change `WINDOW_WIDTH`/`WINDOW_HEIGHT` at the top of the script.

## Voice

| Option                  | Setting                                                                                                                        | Notes                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A different Piper voice | `"engine": "piper", "piperVoice": "<name>"`                                                                                    | Local, fast, free. Default is now `en_US-joe-medium` (male, CC0). Other male voices with permissive licenses: `en_US-john-medium` and `en_US-bryce-medium` and `en_US-norman-medium` (public domain), `en_US-mike-medium` (CC0), `en_US-sam-medium` (Apache-2.0). `en_US-ryan-high` sounds good but its data is CC BY-NC-SA (non-commercial). Check each model card. `--download-voice` fetches the one you name. |
| Your own voice, cloned  | `"engine": "command"`, `"command": "<venv>/bin/python scripts/demo-video/lib/say-clone.py"`, `"sample": "models/my-voice.wav"` | Chatterbox (Resemble AI, MIT), local: a 10 to 30 second clean recording of you is enough, and every line is then spoken in your voice. Needs Python and PyTorch, a few GB of weights on first run, and a GPU to be quick. Keep the sample in `models/`, which git ignores; pass 2 refuses a sample git would commit.                                                                                              |
| Any other engine        | `"engine": "command"`, `"command": "..."`                                                                                      | Any program that reads text on stdin and writes a WAV to `$OUT`. `$SAMPLE` is passed too.                                                                                                                                                                                                                                                                                                                         |
| espeak-ng               | `"engine": "espeak"` or `--espeak`                                                                                             | Robotic; for timing drafts only.                                                                                                                                                                                                                                                                                                                                                                                  |

Speech is cached by text and voice, so editing one line re-renders one clip.

A cloned voice should be yours or used with its owner's permission. Say in the
video description that the narration is synthesised from your voice, and list
the voice and its license in `DISCLOSURES.md`.

To compare voices, render the title line in each and listen:

```bash
for v in en_US-joe-medium en_US-john-medium en_US-norman-medium; do
  node scripts/demo-video/lib/pass2-audio.mjs --tts-only --voice "$v" --download-voice --out "out/try-$v"
done   # out/try-*/work/tts/01-title.raw.wav
```

## Quick start (demo database, screenshots)

```bash
npm run demo:seed                 # synthetic signals through the real pipeline
npm run demo:serve                # http://127.0.0.1:8787, demo.db

bash scripts/build-extension.sh
node scripts/demo-video/lib/build-cards.mjs          # 01-title, 02-overview

MIND_CAPTURE_CONFIRM=demo bash scripts/demo-video/lib/capture-vscode.sh --install
# or: MIND_CAPTURE_CONFIRM=demo bash scripts/demo-video/lib/capture-vscode.sh --install --xvfb

node scripts/demo-video/lib/mask.mjs                 # frames/ -> frames/masked/
node scripts/demo-video/lib/mask.mjs --check         # OCR gate

node scripts/demo-video/lib/pass1-video.mjs          # silent video + captions.srt
node scripts/demo-video/lib/pass2-audio.mjs --download-voice
```

## One command

On this workstation the dotfiles install `demo-video-env` (see
`~/.data/configuration/modules/demo-video.nix`), which carries the ffmpeg,
Chromium, Piper and Xvfb. Elsewhere use `nix-shell
scripts/demo-video/lib/shell.nix`. Then:

```bash
./scripts/demo-video/make-sample-video.sh
```

It seeds `demo.db` if missing, starts the demo server itself, rebuilds the
extension only when its `.vsix` is older than the sources behind it, renders the
cards, captures VS Code,
mask + PII gate, then both passes. It **refuses** if something already listens
on 8787, because that may be the real database; stop it, or pass
`--use-running-server` after checking the Queue. Missing manual beats become
slates unless `--strict`, and the run ends with a `DRAFT` line. `--help` lists
the rest (`--no-audio`, `--espeak`, `--music`, `--dry-run`).

Output: `<repo-root>/out/demo.mp4` (H.264/AAC, captions burned in and attached
as a soft subtitle track), `<repo-root>/out/captions.srt`,
`<repo-root>/out/manifest.json`. The root `out/` directory is git-ignored.

The capture scripts record whatever is running on the server they are pointed
at, and `127.0.0.1:8787` is just as likely to be a real instance as the demo
one. The VS Code script refuses to run unless `MIND_CAPTURE_CONFIRM=demo` is
set; start `npm run demo:serve` and check the Queue shows the synthetic
personas before confirming. The mask check is a backstop, not permission to
record real mail.

`shots.json` is the single source of truth: ids, durations, captions,
narration and masks. Both passes read it, so changing a duration changes the
video and the voiceover slot together.

### Manual beats

The command palette gets the panel-level shots. Two beats need a real click
inside a webview, so capture them by hand into `frames/` with those names:

- `05-details` — open a queue item's Details/Transcript
- `06-approve` — show the Approve action on a drafted reply

Existing frames are never overwritten without `--force`, so hand-picked
screenshots survive a rerun of the capture script. A draft cut can be made
before they exist with `--allow-missing`; it inserts a plain slate for each
gap and is labelled not-for-submission. The nightly job uses that mode.

## Masking and PII

Masks live on the shot, in source-pixel coordinates:

```json
{
  "id": "04-queue",
  "masks": [
    { "x": 40, "y": 120, "w": 420, "h": 30 },
    { "x": 40, "y": 160, "w": 420, "h": 30, "mode": "solid" }
  ]
}
```

Blur is the default (radius 18, `--radius` to change). `solid` paints black.
Cover the whole value plus a margin — a mask that clips the last characters
still leaks a fragment. Raw captures in `frames/` are never modified; the
masked copies in `frames/masked/` are what pass 1 uses.

The email rule runs on every shot that is not a card (`settings.maskEmails`,
on by default; `--no-email-mask` turns it off). `mask.mjs` OCRs each frame, and
a frame every `settings.emailSampleSeconds` (0.5) of each recording, with
tesseract, and blurs every word that looks like an email address in that spot,
from a little before it appears to a little after. The logic is in
`email-mask.mjs`. An address in a clip recorded against the sample server
means something else was on screen, so treat a hit as a reason to look, then
re-record: the rule hides the address, not the subject or folder names beside it.

Only files named after a shot in `shots.json` are masked and checked. Older
captures in `frames/` are listed as stale and skipped; delete them when you like.

### Frame provenance

`frames/` survives between runs, and only `--real` recording writes video — so a
`.mp4` named after a shot is real-desktop footage unless proven otherwise. The
capture scripts therefore keep a `.provenance.json` sidecar beside the media
(`sample` for `capture-vscode.sh` screenshots, `real` for `record-vscode.sh`
clips); `mask.mjs` carries it into `frames/masked/` and both it and pass 1 audit
every resolved source against it. A sample run **refuses** any video — real-mode
or unprovenanced — before assembly, naming the file and its age; `--real` runs
warn on clips they did not record. Stills are never gated: hand-picked
screenshots and `--skip-vscode` reruns keep working. To reuse old or
wrong-mode frames on purpose, pass `--allow-stale-frames` to
`make-sample-video.sh`/`make-my-vscode-video.sh` (or `--allow-stale-frames` to
`pass1-video.mjs` directly); mask.mjs and pass1-video.mjs also take `--expect
sample|real` when run standalone, and pass 1 prints each shot's resolved source
with its provenance so a wrong-source cut is visible before rendering.

`mask.mjs --check` OCRs every masked frame and exits non-zero on anything that
still looks like an email, phone number, card number, API key or private key.
It is a safety net, not a proof: OCR can miss low-contrast text, so review the
frames as well. `--debug` prints what OCR matched.

## Nightly CI

`scripts/demo-video/lib/nightly.yml` is a complete draft workflow: Ollama model,
demo seed, VS Code capture under Xvfb, emulator capture, masking gate, both
passes, artifact upload.

It is **not active**, and deliberately not under `.github/workflows/`:
`AGENTS.md` makes `.github/` a hard-limit area that needs an issue labelled
`human-approved-scope`. Move it yourself once that approval exists, and pin the
actions to commit SHAs if `security.yml` requires it.

What the nightly job can and cannot do:

- It downloads `qwen2.5:3b-instruct` and seeds with real model calls; expect
  20–40 minutes, not three.
- It slates `05-details` and `06-approve` (no stable selector for a click in a
  webview). The artifact is a review draft; add those two frames by hand for a
  submission.
- It uploads the video as an artifact, never commits it.

## Checks run when this was built

- Cards rendered by Chromium at 1920×1080; pass 1 produced a 3:05, 1080p30
  H.264 cut with burned captions.
- Pass 2 (espeak fallback, `--trim`) produced a 185.0 s file with H.264 video,
  stereo AAC and a `mov_text` subtitle stream.
- Mask gate: a frame with a planted email and phone was flagged (2 hits);
  after two blur regions it passed clean. A phone pattern bug and an unmapped
  filtergraph output were found and fixed this way.
- VS Code capture: the extension installs, the window is found, the command
  palette opens and the Queue panel is captured under Xvfb. A reused profile
  caused silent forwarding to a stale instance, so the script uses a fresh
  profile per run. Capturing against the live server instead of the demo one
  is what added the confirmation gate above.

Not verified here: a full submission cut with real demo data. Treat the first run as a
shakedown and report what breaks. The video covers the VS Code extension only; the Android
client is not part of the demo (see the top-level README).

## Branding, and the two beats the script was missing

- **Hide the editor's branding.** The competition rules disqualify footage with
  third-party trademarks, logos, or branded UI. Record the panel area, not the
  window: no title bar, no product logo, no activity-bar vendor icons. If the
  frame cannot be cropped before recording, `settings.defaultMasks` can blank a
  strip (`mode: "solid"`) on every shot in `shots.json`.
- **`07b-gate`: a send refused by a gate.** Runs the Queue, then `mind.pause`, and
  points at the draft and at Approve without clicking it — `demo-shots.test.ts`
  enforces that no shot clicks Approve or Send. The refusal is the pause flag and
  the send gates, re-read at send time.
- **`10b-kiro`: the Kiro loop.** Not a VS Code shot and it has no director steps:
  it is a clip of a spec, the task it moved, a hook firing, and the resulting
  diff, recorded by the operator and dropped in as `frames/10b-kiro.mp4` (or
  `.png`) before pass 1. No hook firing has been captured yet, so the shot names
  the gap rather than pretending the footage exists.
