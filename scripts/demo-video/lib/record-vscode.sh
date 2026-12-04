#!/usr/bin/env bash
#
# Record the VS Code part of the demo as real video, from your own VS Code.
#
#   ./scripts/demo-video/lib/record-vscode.sh            # every shot with "open" or "manual" in shots.json
#   ./scripts/demo-video/lib/record-vscode.sh 04-queue   # one shot
#
# It opens a new window of your normal VS Code (your profile and extensions)
# and records each shot as a clip in frames/<id>.mp4. Animations, transitions,
# and hover effects are kept. Afterwards it closes only the window it opened.
#
# With --server (how make-my-vscode-video.sh runs it), the window is pointed at
# that sample server and each shot with "steps" in shots.json is played by mind's
# demo director: a drawn cursor moves to each element, highlights it, and clicks
# or drags it for real. The real pointer is hidden. Without --server, it records
# your own server in presentation mode, which shows stand-in names and text.
#
# Backends: Sway or another wlroots compositor (swaymsg, wtype, wf-recorder), or
# X11 (xdotool, ffmpeg x11grab). Chosen automatically.
#
# Options:
#   --server URL     record against this sample server (demo director, no presentation mode)
#   --db PATH        the sample database, for shots that stage data mid-take
#   --profile NAME   use a VS Code profile other than your default
#   --force          re-record shots that already have a clip
#   --no-manual      skip the shots you perform by hand (05-details, 06-approve)
#   --keep-open      leave the window open when done
#   --allow-notifications  record even if desktop pop-ups cannot be paused
#   -h, --help
#
# Safety: presentation mode replaces real content in mind's panels only. VS Code
# itself (title bar, status bar, accounts, other extensions) is not changed, so
# the new window opens with no folder, and mask.mjs --check OCRs every clip.
# Set "defaultMasks" in shots.json for anything else on screen.
#
# Desktop notifications are drawn over every window and would be recorded, so
# they are paused for the run: mako's do-not-disturb mode (which your mako
# config must define, see below), dunst, or swaync. Without one of those it
# refuses unless --allow-notifications is given. For mako, add to its config:
#
#   [mode=do-not-disturb]
#   invisible=1
#
# A take is thrown away, and the run stops, if the director does not confirm
# it started the shot or the VS Code window stops being visible mid-take
# (another window taking the screen, a workspace switch).

# ── Timing: edit these to change the pace of the recording ──────────────────
# Shot length comes from shots.json (settings + narration). These only shape
# how the screen is driven.
FPS=30                 # recording frame rate
PALETTE_WAIT=0.25      # after opening the command palette, before typing
TYPE_DELAY_MS=8        # between typed characters (0 is instant)
BEFORE_ENTER=0.15      # after typing, before Enter
PRE_ROLL=0.3           # recording starts this long before the screen changes
TAIL=0.3               # extra recording after the shot, trimmed in pass 1
WINDOW_WIDTH=1920      # window size to record at (logical pixels)
WINDOW_HEIGHT=1080
WINDOW_WAIT=30         # seconds to wait for the new VS Code window
# ─────────────────────────────────────────────────────────────────────────────

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BASE="$(cd "$HERE/.." && pwd)"
ROOT="$(cd "$BASE/../.." && pwd)"
FRAMES="$BASE/frames"
WORK="$BASE/work"
PROFILE=""
SERVER=""
SAMPLE_DB=""
FORCE=0
MANUAL=1
KEEP_OPEN=0
ALLOW_NOTIFICATIONS=0
ONLY=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile) PROFILE="$2"; shift 2 ;;
    --server) SERVER="$2"; shift 2 ;;
    --db) SAMPLE_DB="$2"; shift 2 ;;
    --force) FORCE=1; shift ;;
    --no-manual) MANUAL=0; shift ;;
    --keep-open) KEEP_OPEN=1; shift ;;
    --allow-notifications) ALLOW_NOTIFICATIONS=1; shift ;;
    -h|--help) sed -n '2,46p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "unknown option: $1 (try --help)" >&2; exit 2 ;;
    *) ONLY+=("$1"); shift ;;
  esac
done

mkdir -p "$FRAMES" "$WORK"

if [[ -n "${SWAYSOCK:-}" || -n "${WAYLAND_DISPLAY:-}" ]]; then
  BACKEND=wayland
  needed=(swaymsg wtype wf-recorder node code)
else
  BACKEND=x11
  needed=(xdotool ffmpeg node code)
fi
missing=""
for tool in "${needed[@]}"; do command -v "$tool" >/dev/null || missing="$missing $tool"; done
if [[ -n "$missing" ]]; then
  echo "error: missing tools for the $BACKEND backend:$missing" >&2
  echo "       nix-shell scripts/demo-video/lib/shell.nix" >&2
  exit 1
fi
if [[ "$BACKEND" == "wayland" && -z "${SWAYSOCK:-}" ]]; then
  echo "error: Wayland without Sway. Window placement uses swaymsg; run under Sway or X11." >&2
  exit 1
fi

# Presentation mode is what keeps real data out of the recording, so refuse to
# start unless the installed mind extension has it. An older extension would
# ignore the command and every panel would show real names and text.
ext_dir="${VSCODE_EXTENSIONS:-$HOME/.vscode/extensions}"
ext_pkg="$(ls -td "$ext_dir"/mind-local.mind-vscode-*/package.json 2>/dev/null | head -n1 || true)"
needs_cmd="mind.presentationMode.on"
[[ -n "$SERVER" ]] && needs_cmd="mind.demoDirector.on"
if [[ -z "$ext_pkg" ]] || ! grep -q "\"$needs_cmd\"" "$ext_pkg"; then
  echo "refusing: the mind extension in $ext_dir has no $needs_cmd." >&2
  echo "          Build and install the current one first: bash scripts/build-extension.sh" >&2
  exit 1
fi

# The director reads its file beside the API token (demo-director.ts). The
# demo token lives in the demo's own config dir — <data dir>/demo/config.
DEMO_BASE="${MIND_DATA_DIR:-$HOME/.data/kIiYOSJe/mind}"
if [[ "$(basename "$DEMO_BASE")" == "demo" ]]; then
  DEMO_DATA_DIR="$DEMO_BASE"
else
  DEMO_DATA_DIR="$DEMO_BASE/demo"
fi
DIRECTOR_FILE="$(dirname "${MIND_TOKEN_FILE:-${MIND_CONFIG_DIR:-$DEMO_DATA_DIR/config}/token}")/demo-director.json"
ACK_FILE="${DIRECTOR_FILE%.json}.ack"
SEQ="$(date +%s)"
ACK_WAIT=20            # seconds to wait for the director to confirm a shot

# ── desktop notifications ─────────────────────────────────────────────────────
NOTIFY_RESTORE=""
pause_notifications() {
  if pgrep -x mako >/dev/null && command -v makoctl >/dev/null; then
    local conf="${XDG_CONFIG_HOME:-$HOME/.config}/mako/config"
    if grep -qs '^\[mode=do-not-disturb\]' "$conf"; then
      makoctl mode -a do-not-disturb >/dev/null && NOTIFY_RESTORE="makoctl mode -r do-not-disturb"
      makoctl dismiss --all >/dev/null 2>&1 || true
    fi
  elif pgrep -x dunst >/dev/null && command -v dunstctl >/dev/null; then
    dunstctl set-paused true && NOTIFY_RESTORE="dunstctl set-paused false"
  elif pgrep -x swaync >/dev/null && command -v swaync-client >/dev/null; then
    swaync-client -dn >/dev/null && NOTIFY_RESTORE="swaync-client -df"
  elif ! pgrep -x 'mako|dunst|swaync|fnott' >/dev/null; then
    NOTIFY_RESTORE=":"   # no notification daemon running
  fi
  if [[ -z "$NOTIFY_RESTORE" && "$ALLOW_NOTIFICATIONS" != "1" ]]; then
    echo "refusing: desktop notifications cannot be paused, and they would be recorded" >&2
    echo "          (mail pop-ups show real addresses and subjects). For mako, add to" >&2
    echo "          ~/.config/mako/config:  [mode=do-not-disturb]  invisible=1" >&2
    echo "          or pass --allow-notifications to record anyway." >&2
    exit 1
  fi
  [[ -n "$NOTIFY_RESTORE" && "$NOTIFY_RESTORE" != ":" ]] && echo "==> desktop notifications paused"
  return 0
}
restore_notifications() {
  [[ -n "$NOTIFY_RESTORE" ]] && $NOTIFY_RESTORE >/dev/null 2>&1 || true
  NOTIFY_RESTORE=""
}

# Shot plan from shots.json: id, seconds, how to open it.
PLAN="$(node --input-type=module -e '
  import { loadProject, readNarration, resolveDurations } from "'"$HERE"'/lib.mjs";
  const { shots, settings } = loadProject("'"$HERE"'/shots.json");
  const d = resolveDurations(shots, settings, readNarration("'"$ROOT"'/out"));
  const fs = await import("node:fs");
  for (const s of shots) {
    if (s.steps && "'"$SERVER"'") {
      const file = "'"$WORK"'/steps-" + s.id + ".json";
      fs.writeFileSync(file, JSON.stringify(s.steps));
      console.log(`${s.id}\t${d.get(s.id)}\tsteps\t${file}`);
      continue;
    }
    if (!s.open && !s.manual) continue;
    const how = s.open ? `open\t${s.open}` : `manual\t${s.manual}`;
    console.log(`${s.id}\t${d.get(s.id)}\t${how}`);
  }
')"
if [[ ! -f "$ROOT/out/narration.json" ]]; then
  echo "warn: no out/narration.json; shot lengths are estimates. Run pass2-audio.mjs --tts-only first." >&2
fi

# ── window control ────────────────────────────────────────────────────────────
list_windows() {
  if [[ "$BACKEND" == "wayland" ]]; then
    swaymsg -t get_tree | node -e '
      let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{
        const out=[]; const walk=n=>{ const c=(n.app_id||"")+" "+((n.window_properties||{}).class||"");
          if((n.type==="con"||n.type==="floating_con")&&n.pid&&/code/i.test(c)) out.push(n.id);
          for(const k of [...(n.nodes||[]),...(n.floating_nodes||[])]) walk(k); };
        walk(JSON.parse(s)); console.log(out.join("\n")); });'
  else
    xdotool search --onlyvisible --class '[Cc]ode' 2>/dev/null || true
  fi
}

geometry() {
  if [[ "$BACKEND" == "wayland" ]]; then
    swaymsg -t get_tree | node -e '
      let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{ const id=Number(process.argv[1]);
        const walk=n=>{ if(n.id===id) return n; for(const k of [...(n.nodes||[]),...(n.floating_nodes||[])]){ const f=walk(k); if(f) return f; } };
        const n=walk(JSON.parse(s)); if(!n) process.exit(1);
        const r=n.rect; console.log(`${r.x},${r.y} ${r.width}x${r.height}`); });' "$WID"
  else
    local g; g="$(xdotool getwindowgeometry --shell "$WID")"
    printf '%s,%s %sx%s\n' "$(sed -n 's/^X=//p' <<<"$g")" "$(sed -n 's/^Y=//p' <<<"$g")" \
      "$(sed -n 's/^WIDTH=//p' <<<"$g")" "$(sed -n 's/^HEIGHT=//p' <<<"$g")"
  fi
}

focus() {
  if [[ "$BACKEND" == "wayland" ]]; then
    swaymsg "[con_id=$WID] focus" >/dev/null
  else
    xdotool windowactivate --sync "$WID" 2>/dev/null || true
  fi
}

keys_palette() {
  if [[ "$BACKEND" == "wayland" ]]; then wtype -M ctrl -M shift -k p -m shift -m ctrl
  else xdotool key --clearmodifiers ctrl+shift+p; fi
}
keys_type() {
  if [[ "$BACKEND" == "wayland" ]]; then wtype -d "$TYPE_DELAY_MS" -- "$1"
  else xdotool type --delay "$TYPE_DELAY_MS" -- "$1"; fi
}
keys_enter() {
  if [[ "$BACKEND" == "wayland" ]]; then wtype -k Return; else xdotool key Return; fi
}
keys_escape() {
  if [[ "$BACKEND" == "wayland" ]]; then wtype -k Escape; else xdotool key Escape; fi
}

run_command() {
  focus
  keys_palette
  sleep "$PALETTE_WAIT"
  keys_type "$1"
  sleep "$BEFORE_ENTER"
  keys_enter
}

# The director draws its own cursor; the real pointer would only distract.
hide_pointer() {
  if [[ "$BACKEND" == "wayland" ]]; then swaymsg 'seat * hide_cursor 300' >/dev/null 2>&1 || true
  elif command -v ydotool >/dev/null; then ydotool mousemove --absolute -x 99999 -y 99999 >/dev/null 2>&1 || true
  else xdotool mousemove 99999 99999 2>/dev/null || true; fi
}
show_pointer() {
  # Sway's default is never to hide; set yours again here if your config differs.
  if [[ "$BACKEND" == "wayland" ]]; then swaymsg 'seat * hide_cursor 0' >/dev/null 2>&1 || true; fi
}

# The director writes the seq it started to $ACK_FILE (demo-director.ts).
wait_ack() {
  local seq="$1" deadline=$((SECONDS + ACK_WAIT))
  while (( SECONDS < deadline )); do
    [[ "$(node -e 'try { const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(m.seq) } catch {}' "$ACK_FILE")" == "$seq" ]] && return 0
    sleep 0.1
  done
  return 1
}

# True while the recorded window is on screen (Sway). X11 is not checked.
window_visible() {
  [[ "$BACKEND" == "wayland" ]] || return 0
  swaymsg -t get_tree | node -e '
    let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{ const id=Number(process.argv[1]);
      const walk=n=>{ if(n.id===id) return n; for(const k of [...(n.nodes||[]),...(n.floating_nodes||[])]){ const f=walk(k); if(f) return f; } };
      const n=walk(JSON.parse(s)); process.exit(n && n.visible ? 0 : 1); });' "$WID"
}

# Sleeps for a take, checking twice a second that the window stays on screen.
hold_watch() {
  local end; end="$(node -e "console.log(Date.now() + $1 * 1000)")"
  while (( $(date +%s%3N) < end )); do
    window_visible || return 1
    sleep 0.5
  done
}

# Ends a take that cannot be trusted: no clip is kept and the run stops.
reject_take() {
  stop_recording
  rm -f "$1"
  echo "error: $2" >&2
  echo "       $(basename "$1") was not kept. Fix that and rerun; finished shots are kept." >&2
  exit 1
}

# One message per shot for the demo director: its steps, played from now.
write_control() {
  SEQ=$((SEQ + 1))
  local shot="$1" steps="$2"
  ( umask 077
    node -e 'const [file, seq, shot, server, steps] = process.argv.slice(1);
      require("fs").writeFileSync(file + ".tmp", JSON.stringify({ seq: Number(seq), shot, serverUrl: server, steps: JSON.parse(steps) }));
      require("fs").renameSync(file + ".tmp", file);' "$DIRECTOR_FILE" "$SEQ" "$shot" "$SERVER" "$steps" )
}

# Steps marked "stage" change the sample data mid-take (stage-demo.mjs).
stage_later() {
  local steps_file="$1"
  [[ -n "$SAMPLE_DB" ]] || return 0
  node -e 'for (const s of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")))
    if (s.do === "stage") console.log(s.at + " " + s.what);' "$steps_file" |
  while read -r at what; do
    ( sleep "$at"; MIND_DB_PATH="$SAMPLE_DB" MIND_DATA_DIR="$HOME/.data/kIiYOSJe/mind-demo" \
        node "$HERE/stage-demo.mjs" "$what" >/dev/null 2>&1 ) &
  done
}

REC_PID=""
start_recording() {
  local out="$1" geom="$2"
  if [[ "$BACKEND" == "wayland" ]]; then
    wf-recorder -y -g "$geom" -r "$FPS" -c libx264 -f "$out" </dev/null >"$WORK/recorder.log" 2>&1 &
  else
    local pos="${geom%% *}" size="${geom##* }"
    ffmpeg -hide_banner -loglevel error -y -f x11grab -draw_mouse 0 -framerate "$FPS" -video_size "$size" \
      -i "${DISPLAY}+${pos}" -c:v libx264 -preset veryfast -crf 18 "$out" </dev/null >"$WORK/recorder.log" 2>&1 &
  fi
  REC_PID=$!
}
stop_recording() {
  [[ -n "$REC_PID" ]] || return 0
  kill -INT "$REC_PID" 2>/dev/null || true
  wait "$REC_PID" 2>/dev/null || true
  REC_PID=""
}

# Stops the recorder and keeps the clip, or fails the take. A recorder that
# dies before its first frame (a missing ffmpeg device, an unwritable path)
# leaves no file; marking provenance anyway would claim a clip that does not
# exist and hide the failure from pass 1's audit.
finish_recording() {
  local out="$1" id="$2"
  stop_recording
  [[ -s "$out" ]] || reject_take "$out" "the recorder wrote no $id clip (see $WORK/recorder.log)"
  mark_clip "$id"
}

# Every clip this script keeps is real-desktop footage; mark it so a later
# sample run can never pick it up silently (provenance.mjs, issue #47).
mark_clip() {
  node "$HERE/provenance.mjs" record "$FRAMES" real "$1.mp4"
}

# ── open a new window of your VS Code ─────────────────────────────────────────
before="$(list_windows | sort)"
code_env=()
if [[ -n "$SERVER" ]]; then
  # A dedicated instance: the operator's VS Code may already be running, and
  # env vars only reach a process we launch ourselves — so --user-data-dir +
  # --extensions-dir give the take a private profile with the current
  # extension, and MIND_CONFIG_DIR makes it read the demo token (which also
  # puts demo-director.json where DIRECTOR_FILE above expects it).
  USER_DATA="$WORK/vscode-user-data"
  EXTENSIONS="$WORK/vscode-extensions"
  VSIX="$(ls -t "$ROOT"/extension/*.vsix 2>/dev/null | head -n1 || true)"
  [[ -n "$VSIX" ]] || { echo "error: no .vsix found; run bash scripts/build-extension.sh first" >&2; exit 1; }
  # Fresh profile every take: the sidebar's open/closed state persists in
  # user-data, and the single toggle below must always start from open.
  rm -rf "$USER_DATA"
  mkdir -p "$USER_DATA/User"
  cat > "$USER_DATA/User/settings.json" <<'JSON'
{
  "workbench.startupEditor": "none",
  "workbench.welcomePage.walkthroughs.openOnInstall": false,
  "chat.disableAIFeatures": true,
  "security.workspace.trust.enabled": false,
  "telemetry.telemetryLevel": "off",
  "update.mode": "none"
}
JSON
  code --user-data-dir "$USER_DATA" --extensions-dir "$EXTENSIONS" \
    --install-extension "$VSIX" --force >/dev/null
  # No folder argument: with a workspace VS Code opens the Explorer sidebar,
  # and every keystroke/palette attempt to hide it proved unreliable under
  # Xvfb. An empty window has no sidebar at all — the mind panels are
  # workspace-independent webview tabs, so nothing the shots need is lost.
  code_args=(--user-data-dir "$USER_DATA" --extensions-dir "$EXTENSIONS" \
    --disable-workspace-trust --skip-welcome --skip-release-notes)
  # Under Xvfb (or any headless X) Electron must not probe Wayland or GL.
  [[ "$BACKEND" == "x11" ]] && code_args+=(--ozone-platform=x11 --disable-gpu)
  code_env=(MIND_CONFIG_DIR="$DEMO_DATA_DIR/config" MIND_DEMO_DIRECTOR=1)
  echo "==> opening a dedicated VS Code window ($BACKEND)"
else
  code_args=(--new-window)
  [[ -n "$PROFILE" ]] && code_args+=(--profile "$PROFILE")
  echo "==> opening a new VS Code window (${PROFILE:-default profile}, $BACKEND)"
fi
env "${code_env[@]}" code "${code_args[@]}" >"$WORK/vscode.log" 2>&1 &

WID=""
for _ in $(seq 1 "$WINDOW_WAIT"); do
  WID="$(comm -13 <(printf '%s\n' "$before") <(list_windows | sort) | tail -n1)"
  [[ -n "$WID" ]] && break
  sleep 1
done
if [[ -z "$WID" ]]; then
  echo "error: no new VS Code window after ${WINDOW_WAIT}s (see $WORK/vscode.log)" >&2
  exit 1
fi

cleanup() {
  stop_recording
  restore_notifications
  [[ -n "$SERVER" ]] && show_pointer
  rm -f "$DIRECTOR_FILE" "$ACK_FILE"
  if [[ -n "$WID" ]]; then
    if [[ -n "$SERVER" ]]; then run_command "mind: Demo Director Off" 2>/dev/null || true
    else run_command "mind: Presentation Mode Off" 2>/dev/null || true; fi
    if [[ "$KEEP_OPEN" == "0" ]]; then
      sleep 0.5
      if [[ "$BACKEND" == "wayland" ]]; then swaymsg "[con_id=$WID] kill" >/dev/null 2>&1 || true
      else xdotool windowclose "$WID" 2>/dev/null || true; fi
    fi
  fi
}
trap cleanup EXIT INT TERM

if [[ "$BACKEND" == "wayland" ]]; then
  swaymsg "[con_id=$WID] floating enable, resize set $WINDOW_WIDTH $WINDOW_HEIGHT, move position 0 0" >/dev/null
else
  xdotool windowsize "$WID" "$WINDOW_WIDTH" "$WINDOW_HEIGHT" 2>/dev/null || true
  xdotool windowmove "$WID" 0 0 2>/dev/null || true
fi
sleep 8
focus
keys_escape
pause_notifications

if [[ -n "$SERVER" ]]; then
  echo "==> demo director on, against $SERVER"
  rm -f "$ACK_FILE"
  run_command "mind: Demo Director On"
  # Point the window at the sample server before the first shot, and make sure
  # the director heard it: without that every take would be an idle window.
  write_control "setup" '[]'
  if ! wait_ack "$SEQ"; then
    echo "    no answer from the director; trying the command once more"
    run_command "mind: Demo Director On"
    if ! wait_ack "$SEQ"; then
      echo "error: the demo director did not start in the new window within ${ACK_WAIT}s." >&2
      echo "       The palette command probably never reached VS Code. Check that" >&2
      echo "       $( [[ "$BACKEND" == wayland ]] && echo wtype || echo xdotool ) can type into it, and that it runs the extension from" >&2
      echo "       bash scripts/build-extension.sh (it needs the demo-director.ack change)." >&2
      exit 1
    fi
  fi
  sleep 1
  hide_pointer
else
  echo "==> presentation mode on"
  run_command "mind: Presentation Mode On"
fi
sleep 1
run_command "Notifications: Clear All Notifications"
sleep 0.5

GEOM="$(geometry)"
echo "==> recording $GEOM at $FPS fps into $FRAMES"

wanted() {
  [[ ${#ONLY[@]} -eq 0 ]] && return 0
  local id
  for id in "${ONLY[@]}"; do [[ "$id" == "$1" ]] && return 0; done
  return 1
}

while IFS=$'\t' read -r id seconds how what; do
  [[ -n "$id" ]] || continue
  wanted "$id" || continue
  out="$FRAMES/$id.mp4"
  if [[ -f "$out" && "$FORCE" != "1" ]]; then echo "keep   $id (exists; --force to re-record)"; continue; fi
  hold="$(node -e "console.log(Math.max(0.5, $seconds - $PRE_ROLL + $TAIL).toFixed(2))")"

  if [[ "$how" == "steps" ]]; then
    focus
    window_visible || reject_take "$out" "the VS Code window is not on screen before $id"
    start_recording "$out" "$GEOM"
    sleep "$PRE_ROLL"
    write_control "$id" "$(cat "$what")"
    wait_ack "$SEQ" || reject_take "$out" "the demo director did not start $id within ${ACK_WAIT}s"
    stage_later "$what"
    hold_watch "$hold" || reject_take "$out" "the VS Code window left the screen during $id"
    finish_recording "$out" "$id"
    echo "rec    $id ${seconds}s (director)"
    continue
  fi

  if [[ "$how" == "manual" ]]; then
    if [[ "$MANUAL" == "0" || ! -t 0 ]]; then echo "skip   $id (manual)"; continue; fi
    echo
    echo "manual $id: $what"
    read -r -p "       Press Enter, then do it. Recording ${seconds}s. " </dev/tty
    focus
    start_recording "$out" "$GEOM"
    hold_watch "$hold" || reject_take "$out" "the VS Code window left the screen during $id"
    finish_recording "$out" "$id"
    echo "rec    $id ${seconds}s"
    continue
  fi

  # Type the command first, so the recording shows the screen change, not the typing.
  focus
  keys_palette
  sleep "$PALETTE_WAIT"
  keys_type "$what"
  sleep "$BEFORE_ENTER"
  start_recording "$out" "$GEOM"
  sleep "$PRE_ROLL"
  keys_enter
  hold_watch "$hold" || reject_take "$out" "the VS Code window left the screen during $id"
  finish_recording "$out" "$id"
  echo "rec    $id ${seconds}s"
done <<<"$PLAN"

echo
echo "clips in $FRAMES; next: node scripts/demo-video/lib/mask.mjs && node scripts/demo-video/lib/mask.mjs --check"
