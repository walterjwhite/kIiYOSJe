#!/usr/bin/env bash
#
# Record the VS Code part of the demo as real video, from your own VS Code.
#
#   ./scripts/demo-video/lib/record-vscode.sh            # every shot with "open" or "manual" in shots.json
#   ./scripts/demo-video/lib/record-vscode.sh 04-queue   # one shot
#
# It opens a new window of your normal VS Code (your profile, extensions, and
# server connection), turns on mind's presentation mode in that window so every
# panel shows stand-in names and text, and records each shot as a clip in
# frames/<id>.mp4. Animations, transitions, and hover effects are kept.
# Afterwards it turns presentation mode off and closes only the window it opened.
#
# Backends: Sway or another wlroots compositor (swaymsg, wtype, wf-recorder), or
# X11 (xdotool, ffmpeg x11grab). Chosen automatically.
#
# Options:
#   --profile NAME   use a VS Code profile other than your default
#   --force          re-record shots that already have a clip
#   --no-manual      skip the shots you perform by hand (05-details, 06-approve)
#   --keep-open      leave the window open when done
#   -h, --help
#
# Safety: presentation mode replaces real content in mind's panels only. VS Code
# itself (title bar, status bar, accounts, other extensions) is not changed, so
# the new window opens with no folder, and mask.mjs --check OCRs every clip.
# Set "defaultMasks" in shots.json for anything else on screen.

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
FORCE=0
MANUAL=1
KEEP_OPEN=0
ONLY=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile) PROFILE="$2"; shift 2 ;;
    --force) FORCE=1; shift ;;
    --no-manual) MANUAL=0; shift ;;
    --keep-open) KEEP_OPEN=1; shift ;;
    -h|--help) sed -n '2,27p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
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
if [[ -z "$ext_pkg" ]] || ! grep -q '"mind.presentationMode.on"' "$ext_pkg"; then
  echo "refusing: the mind extension in $ext_dir has no presentation mode." >&2
  echo "          Build and install the current one first: bash scripts/build-extension.sh" >&2
  exit 1
fi

# Shot plan from shots.json: id, seconds, how to open it.
PLAN="$(node --input-type=module -e '
  import { loadProject, readNarration, resolveDurations } from "'"$HERE"'/lib.mjs";
  const { shots, settings } = loadProject("'"$HERE"'/shots.json");
  const d = resolveDurations(shots, settings, readNarration("'"$ROOT"'/out"));
  for (const s of shots) {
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

REC_PID=""
start_recording() {
  local out="$1" geom="$2"
  if [[ "$BACKEND" == "wayland" ]]; then
    wf-recorder -y -g "$geom" -r "$FPS" -c libx264 -f "$out" >"$WORK/recorder.log" 2>&1 &
  else
    local pos="${geom%% *}" size="${geom##* }"
    ffmpeg -hide_banner -loglevel error -y -f x11grab -framerate "$FPS" -video_size "$size" \
      -i "${DISPLAY}+${pos}" -c:v libx264 -preset veryfast -crf 18 "$out" >"$WORK/recorder.log" 2>&1 &
  fi
  REC_PID=$!
}
stop_recording() {
  [[ -n "$REC_PID" ]] || return 0
  kill -INT "$REC_PID" 2>/dev/null || true
  wait "$REC_PID" 2>/dev/null || true
  REC_PID=""
}

# ── open a new window of your VS Code ─────────────────────────────────────────
before="$(list_windows | sort)"
code_args=(--new-window)
[[ -n "$PROFILE" ]] && code_args+=(--profile "$PROFILE")
echo "==> opening a new VS Code window (${PROFILE:-default profile}, $BACKEND)"
code "${code_args[@]}" >"$WORK/vscode.log" 2>&1 &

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
  if [[ -n "$WID" ]]; then
    run_command "mind: Presentation Mode Off" 2>/dev/null || true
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
sleep 3
focus
keys_escape

echo "==> presentation mode on"
run_command "mind: Presentation Mode On"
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

  if [[ "$how" == "manual" ]]; then
    if [[ "$MANUAL" == "0" || ! -t 0 ]]; then echo "skip   $id (manual)"; continue; fi
    echo
    echo "manual $id: $what"
    read -r -p "       Press Enter, then do it. Recording ${seconds}s. " </dev/tty
    focus
    start_recording "$out" "$GEOM"
    sleep "$hold"
    stop_recording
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
  sleep "$hold"
  stop_recording
  echo "rec    $id ${seconds}s"
done <<<"$PLAN"

echo
echo "clips in $FRAMES; next: node scripts/demo-video/lib/mask.mjs && node scripts/demo-video/lib/mask.mjs --check"
