#!/usr/bin/env bash
#
# submission-audit — read-only check to run before packing the repo for a submission.
# It writes nothing. Exit 1 on a FAIL, 0 otherwise; WARN lines are for a human.
#
#   bash scripts/submission-audit.sh
#
# FAIL: a secret-shaped string anywhere in git history, or a commit/tag identity that is
#       neither the allowed email nor a bot.
# WARN: uncommitted changes, tool leftovers (.freebuff), odd tag names, unreachable git
#       objects (they ride along in a tarball), personal-name matches, and email
#       addresses that are not the allowed one or a reserved/placeholder domain.
#
# Environment:
#   AUDIT_ALLOW_EMAIL   the one personal address that may appear (default: HEAD's author email)
#   AUDIT_NAMES         extended regex for names to flag (default: walter|wjwhite)
#   AUDIT_NAME_OK       extended regex of lines to ignore for the name check (default:
#                       the GitHub username, walterjwhite)

set -uo pipefail
cd "$(git rev-parse --show-toplevel)"

ALLOW="${AUDIT_ALLOW_EMAIL:-$(git log -1 --format=%ae)}"
NAMES="${AUDIT_NAMES:-walter|wjwhite}"
NAME_OK="${AUDIT_NAME_OK:-walterjwhite}"
FAILS=0
fail() { echo "FAIL  $*"; FAILS=$((FAILS + 1)); }
warn() { echo "WARN  $*"; }
ok() { echo "ok    $*"; }

# Reserved or placeholder domains: never a real person.
PLACEHOLDER='@([a-z0-9.-]*\.)?(example\.(com|org|net)|example|test|invalid|demo\.corp|x\.com|y\.com|corp\.com|corp\.io|github\.com|accounts\.google\.com|google\.com|codebuff\.com|users\.noreply\.github\.com)$'
SECRET='(AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,}|sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{32,}|csk-[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|-----BEGIN [A-Z ]*PRIVATE KEY-----)'

echo "== working tree"
if [ -n "$(git status --porcelain)" ]; then warn "uncommitted changes (the tarball will not match HEAD):"; git status --short | sed 's/^/        /'; else ok "clean"; fi
[ -d .freebuff ] && warn ".freebuff/ is present (tool project id; delete it before packing)"

echo "== tags"
BAD_TAGS=$(git tag | grep -vE '^v[0-9]+\.[0-9]+\.[0-9]+$|^mind-parity-' || true)
if [ -n "$BAD_TAGS" ]; then warn "unusual tag names: $(echo "$BAD_TAGS" | tr '\n' ' ')(git tag -d NAME)"; else ok "tag names"; fi

echo "== identities (every ref)"
BAD_ID=$( {
  git log --all --format='%ae%n%ce'
  git for-each-ref refs/tags --format='%(taggeremail)' | tr -d '<>'
} | sort -u | grep -v '^$' | grep -viE "^${ALLOW//./\\.}\$|bot\]|^noreply@|users\.noreply\.github\.com\$" || true)
if [ -n "$BAD_ID" ]; then fail "unexpected commit/tag emails: $(echo "$BAD_ID" | tr '\n' ' ')"; else ok "only $ALLOW and bots"; fi

echo "== unreachable objects"
UNREACH=$(git fsck --unreachable --no-reflogs 2>/dev/null | wc -l | tr -d ' ')
if [ "$UNREACH" -gt 0 ]; then warn "$UNREACH unreachable git objects would ride along in a tarball. To drop them: git reflog expire --expire=now --all && git gc --prune=now"; else ok "none"; fi

echo "== secrets (tracked files, then every blob in .git)"
TRACKED=$(git grep -InE "$SECRET" -- . ':!package-lock.json' | grep -v 'secret-scan:allow' | cut -c1-120 || true)
if [ -n "$TRACKED" ]; then fail "secret-shaped string in a tracked file (also: node scripts/check-secrets.mjs --all):"; echo "$TRACKED" | sed 's/^/        /'; else ok "tracked files"; fi
HIST=$(git cat-file --batch-all-objects --batch-check='%(objecttype) %(objectname) %(objectsize)' \
  | awk '$1=="blob" && $3<3000000{print $2}' | git cat-file --batch 2>/dev/null \
  | LC_ALL=C grep -aoE "$SECRET" | sort -u | grep -v 'fake' || true)
if [ -n "$HIST" ]; then fail "secret-shaped strings in history: $(echo "$HIST" | wc -l | tr -d ' ') distinct (inspect with git log -S)"; else ok "history"; fi

echo "== emails (tracked files)"
OTHER=$(git grep -IhoE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' -- . ':!package-lock.json' \
  | sort -u | grep -viE "^${ALLOW//./\\.}\$" | grep -viE "$PLACEHOLDER" || true)
if git grep -Iq "$ALLOW" -- .; then warn "$ALLOW appears in a tracked file"; fi
if [ -n "$OTHER" ]; then warn "addresses to confirm are invented, not real people: $(echo "$OTHER" | tr '\n' ' ')"; else ok "no unexplained addresses"; fi

echo "== emails and phone numbers in the demo database"
for db in $(git ls-files '*.db'); do
  if command -v python3 >/dev/null; then
    python3 - "$db" "$PLACEHOLDER" "$ALLOW" <<'PY'
import re, sqlite3, sys
db, placeholder, allow = sys.argv[1:4]
con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
em, ph = set(), set()
for (t,) in con.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%' and name not like '%_fts%'"):
    for row in con.execute(f'select * from "{t}"'):
        for v in row:
            if isinstance(v, str):
                em.update(m.lower() for m in re.findall(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", v))
                ph.update(re.findall(r"(?<!\d)(?:\+?1[ -.]?)?\(?\d{3}\)?[ -.]\d{3}[ -.]\d{4}(?!\d)", v))
odd = sorted(e for e in em if e != allow and not re.search(placeholder, e))
print(f"      {db}: {len(em)} addresses, {len(ph)} phone-shaped numbers")
if odd: print("WARN  addresses to confirm are invented, not real people:", " ".join(odd))
if ph: print("WARN  phone-shaped numbers:", " ".join(sorted(ph)))
PY
  else warn "python3 missing; skipped $db"; fi
done

echo "== names ($NAMES)"
HITS=$(git grep -InEi "$NAMES" -- . ':!package-lock.json' ':!CHANGELOG.md' ':!scripts/submission-audit.sh' | grep -viE "$NAME_OK" | cut -c1-140 || true)
if [ -n "$HITS" ]; then warn "personal-name matches (decide whether each belongs):"; echo "$HITS" | sed 's/^/        /'; else ok "none"; fi
echo
if [ "$FAILS" -gt 0 ]; then echo "$FAILS FAIL"; exit 1; fi
echo "no FAILs"
