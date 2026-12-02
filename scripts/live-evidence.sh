#!/usr/bin/env bash
#
# live-evidence — print the two numbers RESULTS.md says it cannot yet give, from the
# operator's own live database. Read-only: it plans a replay and counts events; it
# writes nothing. Run it against the real data dir, not the demo.
#
#   bash scripts/live-evidence.sh [--since 2026-11-16] [--direction work/github-notifications]
#
# Paste the output into RESULTS.md under "Not yet answered", labelled as a replay
# where it is one. Needs the server running (for `mind reprocess`) and `sqlite3` or `python3`.

set -euo pipefail

SINCE="2026-11-16"
DIRECTION="work/github-notifications"
while [ $# -gt 0 ]; do
  case "$1" in
    --since) SINCE="$2"; shift 2 ;;
    --direction) DIRECTION="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

DATA_DIR="${MIND_DATA_DIR:-$HOME/.data/kIiYOSJe/mind}"
DB="${MIND_DB_PATH:-$DATA_DIR/mind.db}"

if [ ! -f "$DB" ]; then
  echo "no database at $DB (set MIND_DB_PATH or MIND_DATA_DIR)" >&2
  exit 1
fi
case "$DB" in
  *demo.db) echo "refusing to run against the synthetic demo database: $DB" >&2; exit 1 ;;
esac

count_unfiled() {
  # events.at is ISO-8601 text, so a string comparison is a date comparison.
  local q="select count(*) from events where kind = 'signal.unfiled' and at >= '$SINCE';"
  if command -v sqlite3 >/dev/null; then
    sqlite3 -readonly "$DB" "$q"
  elif command -v python3 >/dev/null; then
    python3 - "$DB" "$q" <<'PY'
import sqlite3, sys
con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
print(con.execute(sys.argv[2]).fetchone()[0])
PY
  else
    echo "sqlite3 or python3 is required" >&2
    return 1
  fi
}

echo "## Wrong filings pulled back to the Queue (since $SINCE)"
echo
echo "signal.unfiled events: $(count_unfiled)"
echo
echo "## Replay of $DIRECTION since $SINCE (plan only, writes nothing)"
echo
npx mind reprocess --since "$SINCE" --direction "$DIRECTION"
echo
echo "## Coverage after the posture change"
echo
npx mind coverage 8 --markdown
echo
echo "Label any number from the replay above as a replay, not as a week under the change."
