#!/usr/bin/env bash
# block-guard.test.sh — the Stop guard nudges once when 2+ code files changed in a registered
# block without its records or docs, and stays silent in every other case.
#
#   bash .claude/hooks/block-guard.test.sh        exit 0 = all pass
#
# Needs node only (no python3). The touch log lives in /tmp, written here the way block-touch.sh
# writes it, under a session id unique to this run.
set -uo pipefail
GUARD="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/block-guard.sh"
T="$(mktemp -d)"; SID="bgtest-$$-$RANDOM"; LOG="/tmp/claude-block-touch-$SID.log"
trap 'rm -rf "$T"; rm -f "$LOG"' EXIT
command -v cygpath >/dev/null 2>&1 && T="$(cygpath -m "$T")"
fail=0
mkdir -p "$T/.claude"

reg() { printf '%s' "$1" > "$T/.claude/blocks.json"; }
touchlog() { : > "$LOG"; local f; for f in "$@"; do echo "$T/$f" >> "$LOG"; done; }
payload() { node -e 'process.stdout.write(JSON.stringify({session_id:process.argv[1],cwd:process.argv[2],stop_hook_active:process.argv[3]==="1"}))' "$SID" "$T" "${1:-0}"; }
run() { CLAUDE_PROJECT_DIR="${PROJ-$T}" bash "$GUARD" 2>&1 <<<"$(payload "${1:-0}")"; }
check() { # <name> <want: silent|block> <output> [substring that must be in the reason]
  local name="$1" want="$2" out="$3" sub="${4:-}"
  if [ "$want" = silent ]; then
    [ -z "$out" ] && echo "ok   silent $name" || { echo "FAIL silent $name → $out"; fail=1; }
  else
    printf '%s' "$out" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); if(d.decision!=="block"||!d.reason.includes(process.argv[1])) process.exit(1)' "$sub" 2>/dev/null \
      && echo "ok   block  $name" || { echo "FAIL block  $name → ${out:-<empty>}"; fail=1; }
  fi
}

REG='{"blocks":{"school":{"path":"src/school","context":["README.md"],"docs":["content/school.mdx"]},"school-timetable":{"path":"src/school/timetable"},"plain":{"path":"src/plain"}}}'
reg "$REG"

# exemptions and missing inputs
rm -f "$LOG"
check "no touch log" silent "$(run)"
: > "$LOG"
check "empty touch log" silent "$(run)"
touchlog src/school/a.ts src/school/b.ts
check "headless run is exempt" silent "$(KUN_HEADLESS=1 run)"
check "stop_hook_active" silent "$(run 1)"
mv "$T/.claude/blocks.json" "$T/blocks.off"
check "no blocks.json" silent "$(run)"
mv "$T/blocks.off" "$T/.claude/blocks.json"

# the nudge, its exact text, and the one-shot clear
touchlog src/school/a.ts src/school/b.ts
out="$(run)"
check "2 code files, no records" block "$out" "'school' (2 code files changed): update src/school/README.md, content/school.mdx;"
want="Block protocol: this session changed code in registered block(s) without updating their records or docs. Before finishing, do the post-work updates (or state explicitly why the change is too trivial to document):
- 'school' (2 code files changed): update src/school/README.md, content/school.mdx; then comment/close the related GitHub issue (gh issue list --search \"school\")"
got="$(printf '%s' "$out" | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).reason' 2>/dev/null)"
[ "$got" = "$want" ] && echo "ok   exact reason text" || { echo "FAIL reason text → $got"; fail=1; }
check "log cleared after one nudge" silent "$(run)"

# thresholds and satisfied records
touchlog src/school/a.ts
check "single file passes" silent "$(run)"
touchlog src/school/a.ts src/school/b.ts src/school/README.md
check "record touched" silent "$(run)"
touchlog src/school/a.ts src/school/b.ts src/school/ISSUE.md
check "ISSUE.md touched" silent "$(run)"
touchlog src/school/a.ts src/school/b.ts content/school.mdx
check "docs touched" silent "$(run)"
touchlog src/school/a.ts src/school/b.ts
check "BLOCK_GUARD_MIN_FILES=3" silent "$(BLOCK_GUARD_MIN_FILES=3 run)"
touchlog src/school/a.ts src/school/b.ts
check "BLOCK_GUARD_MIN_FILES=1 single-file" block "$(touchlog src/school/a.ts; BLOCK_GUARD_MIN_FILES=1 run)" "'school' (1 code files changed)"
touchlog src/elsewhere/a.ts src/elsewhere/b.ts
check "files outside any block" silent "$(run)"

# deepest block owns the file; the parent is not charged for it
touchlog src/school/timetable/a.ts src/school/timetable/b.ts
out="$(run)"
check "deepest block named" block "$out" "'school-timetable' (2 code files changed): update src/school/timetable/README.md"
printf '%s' "$out" | grep -q "'school' (" && { echo "FAIL parent block also charged"; fail=1; } || echo "ok   parent block not charged"
# a folder that only shares the block path as a prefix is not inside the block
touchlog src/plain-extra/a.ts src/plain-extra/b.ts
check "sibling folder with the same prefix" silent "$(run)"
# no context → falls back to README.md under the block path
touchlog src/plain/a.ts src/plain/b.ts
check "default context README.md" block "$(run)" "update src/plain/README.md;"

# light protocol: only a block that has context is held to its records
reg '{"protocol":"light","blocks":{"school":{"path":"src/school","context":["CLAUDE.md"]},"plain":{"path":"src/plain"}}}'
touchlog src/plain/a.ts src/plain/b.ts
check "light: block without context skipped" silent "$(run)"
touchlog src/school/a.ts src/school/b.ts
check "light: block with context flagged" block "$(run)" "update src/school/CLAUDE.md"
reg "$REG"

# the project comes from CLAUDE_PROJECT_DIR, else the payload's cwd
touchlog src/school/a.ts src/school/b.ts
check "cwd used when CLAUDE_PROJECT_DIR unset" block "$(env -u CLAUDE_PROJECT_DIR bash "$GUARD" 2>&1 <<<"$(payload)")" "'school'"
touchlog src/school/a.ts src/school/b.ts
check "empty CLAUDE_PROJECT_DIR falls to cwd" block "$(PROJ= run)" "'school'"

[ $fail = 0 ] && echo "block-guard: all cases pass" || echo "block-guard: FAILURES"
exit $fail
