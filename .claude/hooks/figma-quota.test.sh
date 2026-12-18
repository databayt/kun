#!/usr/bin/env bash
# figma-quota.test.sh — the Figma MCP counter counts every call, stays silent until 5 calls before
# the monthly cap, then tells Claude how many remain.
#
#   bash .claude/hooks/figma-quota.test.sh        exit 0 = all pass
set -uo pipefail
HOOK="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/figma-quota.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
fail=0
F="$T/.claude/state/figma-mcp-$(date +%Y-%m).count"

run() { HOME="$T" bash "$HOOK" <<<'{"tool_name":"mcp__figma__get_metadata"}' 2>&1; echo "rc=$?"; }
count() { cat "$F" 2>/dev/null | tr -d '[:space:]'; }
seed() { mkdir -p "$T/.claude/state"; printf '%s\n' "$1" > "$F"; }
# <name> <seed count|none> <expected count after> <expected message|silent> [env assignments...]
case_() {
  local name="$1" seedv="$2" wantn="$3" wantmsg="$4"; shift 4
  rm -f "$F"; [ "$seedv" = none ] || seed "$seedv"
  local out; out="$(env "$@" HOME="$T" bash "$HOOK" <<<'{}' 2>&1; echo "rc=$?")"
  local rc="${out##*rc=}" body="${out%rc=*}"
  [ "$rc" = 0 ] || { echo "FAIL $name: exit $rc"; fail=1; return; }
  [ "$(count)" = "$wantn" ] || { echo "FAIL $name: counter $(count) want $wantn"; fail=1; return; }
  if [ "$wantmsg" = silent ]; then
    [ -z "$body" ] && echo "ok   $name" || { echo "FAIL $name: expected silence, got $body"; fail=1; }
  else
    printf '%s' "$body" | node -e '
      const d=JSON.parse(require("fs").readFileSync(0,"utf8")), m=process.argv[1];
      if(d.systemMessage!==m||d.hookSpecificOutput.additionalContext!==m||d.hookSpecificOutput.hookEventName!=="PostToolUse") process.exit(1)' "$wantmsg" \
      && echo "ok   $name" || { echo "FAIL $name: got $body"; fail=1; }
  fi
}
msg() { echo "Figma MCP: call $1 of ~$2 this month ($3 left on the free plan). Prefer rendered PNGs, Adobe/Canva/Claude Design, or HTML templates for the rest of the month."; }

case_ "first call creates the counter, silent"   none 1  silent
case_ "call 14 of 20 is silent"                  13   14 silent
case_ "call 15 of 20 starts the warning"         14   15 "$(msg 15 20 5)"
case_ "call 20 of 20 has none left"              19   20 "$(msg 20 20 0)"
case_ "past the cap clamps left to 0"            24   25 "$(msg 25 20 0)"
case_ "custom cap 10: call 4 silent"             3    4  silent FIGMA_MCP_MONTHLY_CAP=10
case_ "custom cap 10: call 5 warns"              4    5  "$(msg 5 10 5)" FIGMA_MCP_MONTHLY_CAP=10
# the state dir is created when missing, and the count file is monthly
rm -rf "$T/.claude"; HOME="$T" bash "$HOOK" <<<'{}' >/dev/null 2>&1
[ -f "$F" ] && echo "ok   creates ~/.claude/state" || { echo "FAIL state dir not created"; fail=1; }

[ $fail = 0 ] && echo "figma-quota: all cases pass" || echo "figma-quota: FAILURES"
exit $fail
