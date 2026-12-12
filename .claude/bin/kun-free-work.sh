#!/bin/bash
# kun-free-work — hand one bounded coding task from a Claude session to the free pool, then
# show the diff for review (databayt/kun#427). Subagents cannot change endpoint, so this is how
# an Opus session delegates for $0: through Bash.
#
#   kun-free-work.sh --scope src/lib/coupon.ts,src/tests/lib/coupon.test.ts \
#       --check "pnpm vitest run src/tests/lib/coupon.test.ts" "Add a bogo coupon type: …"
#
#   --scope a,b,…   the paths (files or folders) the worker may change — required
#   --check "cmd"   the command that proves it done (tests, tsc …); a failing check sends the run
#                   down the free retry chain (a second pool model), never to the plan
#   --combo c       the pool class (code default; fast, long)
#   --turns N       max turns (40)
#
# What it does: runs Claude Code on the pool (kun-free.sh, lean: file tools + Bash) through
# kun-claude.sh, so the run is ledgered ($0, job free-work:<repo>); no plan fallback
# (KUN_NO_FALLBACK) — the session that called it is the fallback. Then it lists every path the
# run changed, flags any outside --scope, reruns the check, and prints the diff of the scope.
# It never commits, stages, or reverts: the calling session reviews and lands the work.
# Exit: 0 done and checked · 1 the run or the check failed · 3 it changed paths outside --scope
# · 64 usage. Own data and internal output only: never client data or secrets (free providers
# may read prompts).
set -u
SCOPE=""; CHECK=""; COMBO="code"; TURNS=40
while [ $# -gt 0 ]; do
    case "$1" in
        --scope) SCOPE="${2:-}"; shift 2 ;;
        --check) CHECK="${2:-}"; shift 2 ;;
        --combo) COMBO="${2:-code}"; shift 2 ;;
        --turns) TURNS="${2:-40}"; shift 2 ;;
        -h|--help) sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        --) shift; break ;;
        -*) echo "kun-free-work: unknown option $1" >&2; exit 64 ;;
        *) break ;;
    esac
done
BRIEF="$*"
[ -n "$SCOPE" ] && [ -n "$BRIEF" ] || { echo "usage: kun-free-work.sh --scope <paths> [--check cmd] \"<brief>\"" >&2; exit 64; }
ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "kun-free-work: run it inside a git repo" >&2; exit 64; }
cd "$ROOT" || exit 64
WRAP="${KUN_CLAUDE_WRAPPER:-$(dirname "$0")/kun-claude.sh}"

# Every dirty path and its content hash: the tree is shared with other sessions, so "what the
# worker changed" is what differs from this snapshot, not everything git shows as modified.
snapshot() {
    git status --porcelain=v1 -z -uall | python3 -c '
import hashlib, os, sys
raw = sys.stdin.buffer.read().split(b"\0"); i = 0
while i < len(raw):
    e = raw[i].decode(errors="replace"); i += 1
    if len(e) < 4: continue
    code, path = e[:2], e[3:]
    if code[0] in "RC": i += 1          # a rename carries its old path next
    h = hashlib.sha1(open(path, "rb").read()).hexdigest() if os.path.isfile(path) else "-"
    print(f"{h}\t{path}")'
}
BEFORE=$(mktemp -t kfw-before.XXXX); AFTER=$(mktemp -t kfw-after.XXXX)
trap 'rm -f "$BEFORE" "$AFTER"' EXIT
snapshot | sort > "$BEFORE"

PROMPT="You are working in the git repository at $ROOT.
Task: $BRIEF

Rules:
- Change only these paths: $SCOPE. Read anything you need, but write nothing else.
- Do not run git commands that change state (no add, commit, stash, checkout, reset, push).
- Keep the change small and in the style of the surrounding code.$([ -n "$CHECK" ] && printf '\n- When done, run `%s` and fix the code until it passes.' "$CHECK")
- Finish with two lines: what you changed, and the check's result."

echo "kun-free-work: the pool ($COMBO) is working — scope: $SCOPE" >&2
STARTED=$(date +%s)
KUN_JOB="free-work:$(basename "$ROOT")" KUN_LANE=free KUN_FREE_COMBO="$COMBO" KUN_NO_FALLBACK=1 \
KUN_CHECK="$CHECK" KUN_FREE_LEAN=1 KUN_FREE_LEAN_TOOLS="${KUN_FREE_LEAN_TOOLS:-Read,Write,Edit,Glob,Grep,Bash}" \
    "$WRAP" -p "$PROMPT" --dangerously-skip-permissions --max-turns "$TURNS" </dev/null
RC=$?
echo "kun-free-work: the run took $(( $(date +%s) - STARTED ))s, exit $RC" >&2

snapshot | sort > "$AFTER"
CHANGED=$(comm -13 "$BEFORE" "$AFTER" | cut -f2- | sort -u)
GONE=$(comm -23 "$BEFORE" "$AFTER" | cut -f2- | sort -u)   # dirty before, clean now: reverted or committed by the worker
CHANGED=$(printf '%s\n%s\n' "$CHANGED" "$GONE" | sed '/^$/d' | sort -u)
OUT=""
IFS=',' read -r -a SC <<< "$SCOPE"
while IFS= read -r p; do
    [ -n "$p" ] || continue
    ok=0
    for s in "${SC[@]}"; do s="${s%/}"; case "$p" in "$s"|"$s"/*) ok=1 ;; esac; done
    [ "$ok" = 1 ] || OUT="$OUT$p"$'\n'
done <<< "$CHANGED"

echo; echo "== changed by the worker"; [ -n "$CHANGED" ] && printf '%s\n' "$CHANGED" | sed 's/^/  /' || echo "  (nothing)"
if [ -n "$OUT" ]; then echo "== OUTSIDE --scope (review or restore these yourself)"; printf '%s' "$OUT" | sed 's/^/  /'; fi
CHECK_RC=0
if [ -n "$CHECK" ]; then
    echo "== check: $CHECK"
    bash -c "$CHECK" </dev/null 2>&1 | tail -15; CHECK_RC=${PIPESTATUS[0]}
    echo "  → $([ "$CHECK_RC" = 0 ] && echo pass || echo "FAIL ($CHECK_RC)")"
fi
echo "== diff (scope)"
git --no-pager diff --stat -- "${SC[@]}"
git --no-pager diff -- "${SC[@]}" | head -"${KUN_FREE_WORK_DIFF_LINES:-400}"
git ls-files --others --exclude-standard -- "${SC[@]}" | sed 's/^/  new: /'
[ -n "$OUT" ] && exit 3
[ "$RC" = 0 ] && [ "$CHECK_RC" = 0 ] || exit 1
exit 0
