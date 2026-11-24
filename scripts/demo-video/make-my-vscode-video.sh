#!/usr/bin/env bash
#
# Demo video from your own VS Code: your profile and your server, recorded as
# real video, with mind's presentation mode replacing real names and text.
# Frames are masked and OCR-checked before anything is assembled.
#
#   ./scripts/demo-video/make-my-vscode-video.sh          # the whole video
#   ./scripts/demo-video/make-my-vscode-video.sh --help   # every option
#
# Output: out/demo.mp4 at the repo root. Pace and voice: lib/shots.json
# ("settings"); recording key delays: top of lib/record-vscode.sh. How it works
# and what it needs: lib/README.md.

set -euo pipefail
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/make-demo-video.sh" --real "$@"
