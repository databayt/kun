#!/usr/bin/env bash
# session-media-stale.test.sh — the SessionStart nudge names blocks whose source gained commits
# since their recording was filed, and says nothing in every other case.
#
#   bash .claude/hooks/session-media-stale.test.sh        exit 0 = all pass
set -uo pipefail
HOOK="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/session-media-stale.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
command -v cygpath >/dev/null 2>&1 && T="$(cygpath -m "$T")"
fail=0
export HOME="$T/home"; mkdir -p "$HOME"            # no render caches under it
unset KUN_HEADLESS CLAUDE_PROJECT_DIR RECORD_LIBRARY
LIB="$T/media"; mkdir -p "$LIB"
P="$T/myrepo"; mkdir -p "$P/src/a" "$P/src/b" "$P/.claude"
g() { git -C "$P" -c user.email=t@t -c user.name=t "$@"; }
g init -q
commit() { echo "$RANDOM$RANDOM" > "$P/$1"; g add "$1"; g commit -qm "touch $1"; }
commit src/a/one.ts; SHA0="$(g rev-parse HEAD)"
printf '{"blocks":{"alpha":{"path":"src/a"},"beta":{"path":"src/b"},"nopath":{}}}' > "$P/.claude/blocks.json"
manifest() { printf '%s' "$1" > "$LIB/manifest.json"; }
asset() { printf '{"repo":"%s","block":"%s","sha":"%s"}' "$1" "$2" "$3"; }

run() { RECORD_LIBRARY="$LIB" bash "$HOOK" "$@" <<<"{\"cwd\":\"$P\"}" 2>&1; }
check() { # <name> <expected output | silent> <actual>
  if [ "$2" = silent ]; then [ -z "$3" ] && echo "ok   silent $1" || { echo "FAIL silent $1 → $3"; fail=1; }
  else [ "$3" = "$2" ] && echo "ok   $1" || { echo "FAIL $1"$'\n'"  want: $2"$'\n'"  got:  $3"; fail=1; }; fi
}
line() { echo "🎬 Stale recordings for myrepo: $1 — say 'record <block>' to refresh (detail: bash ~/.claude/scripts/record.sh stale myrepo)"; }

manifest "{\"assets\":[$(asset myrepo alpha "$SHA0")]}"
check "nothing newer than the recording" silent "$(run)"
check "headless run stays silent" silent "$(KUN_HEADLESS=1 run)"
rm "$LIB/manifest.json"
check "no manifest" silent "$(run)"
manifest '{not json'
check "unreadable manifest" silent "$(run)"
manifest "{\"assets\":[$(asset myrepo alpha "$SHA0")]}"
check "cwd without .git" silent "$(CLAUDE_PROJECT_DIR="$T" run)"

commit src/b/two.ts                                   # a commit outside alpha's path
check "commit outside the block path is not stale" silent "$(run)"
commit src/a/three.ts; commit src/a/four.ts
check "stale block, commits counted in its path only" "$(line 'alpha (2 commits behind)')" "$(run)"
check "CLAUDE_PROJECT_DIR wins, trailing slash ok" "$(line 'alpha (2 commits behind)')" "$(CLAUDE_PROJECT_DIR="$P/" run)"

manifest "{\"assets\":[$(asset other alpha "$SHA0")]}"
check "assets of another repo" silent "$(run)"
manifest "{\"assets\":[{\"repo\":\"myrepo\",\"block\":\"alpha\"},$(asset myrepo alpha "$SHA0")]}"
check "asset without sha is ignored" "$(line 'alpha (2 commits behind)')" "$(run)"

# several blocks: sorted by name; the worst sha wins for a block with two recordings; no path = whole repo
SHA1="$(g rev-parse HEAD~1)"
manifest "{\"assets\":[$(asset myrepo beta "$SHA0"),$(asset myrepo alpha "$SHA1"),$(asset myrepo alpha "$SHA0"),$(asset myrepo gone "$SHA0")]}"
check "sorted, max per block, unknown block = whole repo" "$(line 'alpha (2 commits behind), beta (1 commits behind), gone (3 commits behind)')" "$(run)"
rm "$P/.claude/blocks.json"
manifest "{\"assets\":[$(asset myrepo alpha "$SHA0")]}"
check "no blocks.json: whole repo history" "$(line 'alpha (3 commits behind)')" "$(run)"
manifest "{\"assets\":[$(asset myrepo alpha deadbeef)]}"
check "unknown sha counts as 0" silent "$(run)"

[ $fail = 0 ] && echo "session-media-stale: all cases pass" || echo "session-media-stale: FAILURES"
exit $fail
