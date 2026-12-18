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
#   --copy          work in a clone of the last commit, not in this tree, and hand back a patch: other
#                   sessions' half-done edits never reach the worker and it never reaches theirs. An
#                   unattended run (dispatch) always uses it. Only the patch stays, also when the run fails.
#   --with a,b,…    uncommitted files the copy needs (the failing test you just wrote); not in the patch
#   --seed dir      files a dispatched task carries (its failing test): committed in the copy, returned in the
#                   patch, and the check must fail before the work starts (exit 65 when it does not)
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
SCOPE=""; CHECK=""; COMBO="code"; TURNS=40; COPY=0; WITH=""; SEED=""
while [ $# -gt 0 ]; do
    case "$1" in
        --scope) SCOPE="${2:-}"; shift 2 ;;
        --check) CHECK="${2:-}"; shift 2 ;;
        --combo) COMBO="${2:-code}"; shift 2 ;;
        --turns) TURNS="${2:-40}"; shift 2 ;;
        --copy) COPY=1; shift ;;
        --with) WITH="${2:-}"; COPY=1; shift 2 ;;
        --seed) SEED="${2:-}"; COPY=1; shift 2 ;;
        -h|--help) sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        --) shift; break ;;
        -*) echo "kun-free-work: unknown option $1" >&2; exit 64 ;;
        *) break ;;
    esac
done
BRIEF="$*"
[ -n "$SCOPE" ] && [ -n "$BRIEF" ] || { echo "usage: kun-free-work.sh --scope <paths> [--check cmd] \"<brief>\"" >&2; exit 64; }
ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "kun-free-work: run it inside a git repo" >&2; exit 64; }
cd "$ROOT" || exit 64
NAME=$(basename "$ROOT")
WRAP="${KUN_CLAUDE_WRAPPER:-$(dirname "$0")/kun-claude.sh}"

HOME_ROOT="$ROOT"; PATCH=""
if [ "$COPY" = 1 ]; then
    WORK_DIR="${KUN_FREE_WORK_DIR:-$HOME/.kun/dispatch/work}"; mkdir -p "$WORK_DIR" || exit 1
    COPY_DIR=$(mktemp -d "$WORK_DIR/$NAME-$(date +%m%d-%H%M%S)-XXXX") || exit 1
    git clone -q --no-hardlinks --depth 1 "file://$ROOT" "$COPY_DIR" || { echo "kun-free-work: could not copy $ROOT" >&2; exit 1; }
    ROOT="$COPY_DIR"; PATCH="${KUN_FREE_PATCH:-$COPY_DIR.patch}"; cd "$ROOT" || exit 1
    git remote remove origin   # nothing to push to
    # packages are shared, never the .env: a free model has no business with a secret
    [ -d "$HOME_ROOT/node_modules" ] && [ ! -e node_modules ] && ln -s "$HOME_ROOT/node_modules" node_modules
    echo /node_modules >> .git/info/exclude
    if [ -n "$WITH" ]; then
        IFS=',' read -r -a WF <<< "$WITH"
        for f in "${WF[@]}"; do
            case "/$f/" in */../*|*/.env*) echo "kun-free-work: --with refuses $f" >&2; exit 64 ;; esac
            mkdir -p "$(dirname "$f")" && cp "$HOME_ROOT/$f" "$f" || { echo "kun-free-work: --with: no $f" >&2; exit 64; }
        done
        git add -A && git -c core.hooksPath=/dev/null -c user.name=kun -c user.email=noreply@databayt.org commit -qm "inputs"   # so the patch holds the work alone
    fi
    BASE=$(git rev-parse HEAD)
    if [ -n "$SEED" ]; then
        cp -R "$SEED/." . && git add -A && git -c core.hooksPath=/dev/null -c user.name=kun -c user.email=noreply@databayt.org commit -qm "the failing test" || exit 1
    fi
    # a check that passes before any work proves nothing: say so beside the result
    if [ -n "$CHECK" ] && bash -c "$CHECK" </dev/null >/dev/null 2>&1; then PASSED_BEFORE=1; fi
    if [ -n "$SEED" ] && [ "${PASSED_BEFORE:-0}" = 1 ]; then
        echo "kun-free-work: the check passes before any work, so there is nothing to prove" >&2
        cd "$HOME_ROOT" && rm -rf "${COPY_DIR:?}"; exit 65
    fi
fi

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
# Stopped from outside (the runner's timeout): stop the worker and all it started, keep the patch, drop the copy.
# The runner waits 5 s before it kills for good, so the copy is removed by a process that outlives this one.
killtree() { local c; for c in $(pgrep -P "$1"); do killtree "$c"; done; kill -TERM "$1" 2>/dev/null; }
stopped() {
    trap - TERM INT
    [ -n "${CHILD:-}" ] && killtree "$CHILD"
    if [ -n "$PATCH" ]; then
        git add -A -N . 2>/dev/null; git --no-pager diff --binary ${SEED:+"$BASE"} > "$PATCH" 2>/dev/null
        cd "$HOME_ROOT" && nohup rm -rf "${COPY_DIR:?}" >/dev/null 2>&1 &
        echo "== stopped; the unfinished work is in $PATCH"
    fi
    rm -f "$BEFORE" "$AFTER"; exit 143
}
trap stopped TERM INT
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
KUN_JOB="free-work:$NAME" KUN_LANE=free KUN_FREE_COMBO="$COMBO" KUN_NO_FALLBACK=1 \
KUN_CHECK="$CHECK" KUN_FREE_LEAN=1 KUN_FREE_LEAN_TOOLS="${KUN_FREE_LEAN_TOOLS:-Read,Write,Edit,Glob,Grep,Bash}" \
    "$WRAP" -p "$PROMPT" --dangerously-skip-permissions --max-turns "$TURNS" </dev/null &
CHILD=$!   # waited for, not run in front: bash hears a TERM only between commands
wait "$CHILD"; RC=$?; CHILD=""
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
[ "${PASSED_BEFORE:-0}" = 1 ] && echo "  note: this check already passed before the work, so it proves nothing new"
echo "== diff (scope)"
[ -n "$PATCH" ] && git add -A -N . 2>/dev/null   # the clone's own index: new files show in the diff
git --no-pager diff --stat -- "${SC[@]}"
git --no-pager diff -- "${SC[@]}" | head -"${KUN_FREE_WORK_DIFF_LINES:-400}"
git ls-files --others --exclude-standard -- "${SC[@]}" | sed 's/^/  new: /'
END=0
[ "$RC" = 0 ] && [ "$CHECK_RC" = 0 ] || END=1
[ -n "$OUT" ] && END=3
[ "$END" = 0 ] && [ -z "$CHANGED" ] && { echo "kun-free-work: it changed nothing"; END=1; }
if [ -n "$PATCH" ]; then
    if [ -n "$SEED" ]; then git --no-pager diff --binary "$BASE" > "$PATCH"; else git --no-pager diff --binary > "$PATCH"; fi
    # A clone of hogwarts is 3.6 GB and the patch holds all the work, so a failed run keeps the patch alone.
    cd "$HOME_ROOT" && rm -rf "${COPY_DIR:?}"
    if [ "$END" = 0 ]; then
        echo "== land it, after reading it"; echo "  cd $HOME_ROOT && git apply --3way $PATCH"
    else echo "== not proven; the unfinished work is in $PATCH"; fi
fi
[ "$END" = 0 ] || exit "$END"
exit 0
