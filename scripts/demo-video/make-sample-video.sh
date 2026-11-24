#!/usr/bin/env bash
#
# Demo video from the sample instance: a throwaway VS Code against the seeded
# demo database (synthetic personas), filmed as screenshots. Nothing of yours is
# on screen.
#
#   ./scripts/demo-video/make-sample-video.sh            # the whole video
#   ./scripts/demo-video/make-sample-video.sh --help     # every option
#
# Output: out/demo.mp4 at the repo root. Pace and voice: lib/shots.json
# ("settings"). How it works and what it needs: lib/README.md.

set -euo pipefail
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/make-demo-video.sh" "$@"
