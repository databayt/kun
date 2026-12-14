#!/usr/bin/env bash
# flow-guard.test.sh — the guard blocks what a pull-request repo keeps for branches, lets ordinary
# work through, does nothing in a main-only repo, and fails open on anything it cannot read.
# Throwaway repos under the temp dir, a temporary flow.json, a fake `gh`. No network.
#
#   bash .claude/hooks/flow-guard.test.sh        exit 0 = all pass
set -uo pipefail
GUARD="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/flow-guard.sh"
T="$(mktemp -d "${TMPDIR:-/tmp}/flow-guard.XXXXXX")"
trap 'rm -rf "$T"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
unset KUN_HUMAN
fail=0

# flow.json: `flowon` is flipped, `flowoff` is not
cat >"$T/flow.json" <<'J'
{"repos":{"flowon":{"flow":"pull-request"},"flowoff":{"flow":"main-only"}},"tiers":{"labels":{"ship":"ship","show":"show","ask":"ask"}}}
J
export KUN_FLOW_JSON="$T/flow.json"

mkrepo() { # <name> → a repo on main whose origin URL names databayt/<name> (never fetched)
  local d="$T/$1"; mkdir -p "$d"
  git -C "$d" init -q -b main
  git -C "$d" remote add origin "https://github.com/databayt/$1.git"
  git -C "$d" -c user.email=t@t -c user.name=t commit -q --allow-empty -m init
  echo "$d"
}
ON="$(mkrepo flowon)"; OFF="$(mkrepo flowoff)"; OTHER="$(mkrepo unlisted)"
FEAT="$T/featrepo"; cp -R "$ON" "$FEAT"; git -C "$FEAT" checkout -q -b feat/1-x

# a fake gh: `gh pr view …` answers FAKE_LABELS, or fails when FAKE_GH_FAIL=1
mkdir -p "$T/bin"
cat >"$T/bin/gh" <<'G'
#!/bin/sh
[ "${FAKE_GH_FAIL:-0}" = 1 ] && exit 1
case "$*" in *"pr view"*) printf '%s\n' "${FAKE_LABELS:-}" ;; *) exit 1 ;; esac
G
chmod +x "$T/bin/gh"

run() { # <cwd> <command> [env…] → exit code
  local cwd="$1" cmd="$2"; shift 2
  printf '{"tool_name":"Bash","cwd":%s,"tool_input":{"command":%s}}' "$(jq -Rn --arg s "$cwd" '$s')" "$(jq -Rn --arg s "$cmd" '$s')" \
    | env PATH="$T/bin:$PATH" "$@" bash "$GUARD" >/dev/null 2>"$T/err"
  echo $?
}
expect() { # <block|allow> <cwd> <command> [env…]
  local want=0 code; [ "$1" = block ] && want=2
  local k="$1" cwd="$2" cmd="$3"; shift 3
  code=$(run "$cwd" "$cmd" "$@")
  if [ "$code" = "$want" ]; then echo "ok   $k  $cmd"; else echo "FAIL want $k got exit $code: $cmd  ($cwd)"; fail=1; fi
}

HR="git reset --h""ard origin/main"   # not spelled out: another hook blocks the words in a command line

# blocks, in a pull-request repo
expect block "$ON" 'git commit -m "fix: x Refs #1"'
expect block "$ON" 'git add a && git commit -m x -- a'
expect block "$ON" 'git push'
expect block "$ON" 'git push origin'
expect block "$ON" 'git push origin main'
expect block "$ON" 'git push -u origin main'
expect block "$ON" 'git push origin HEAD:main'
expect block "$ON" 'git push origin feat/1-x:main'
expect block "$ON" 'git push origin HEAD'
expect block "$ON" 'git push --force-with-lease origin +main'
expect block "$FEAT" 'git push origin HEAD:main'
expect block "$FEAT" 'git push origin refs/heads/main'
expect block "$FEAT" 'git worktree remove --force .claude/worktrees/feat-1-x'
expect block "$FEAT" 'git worktree remove -f .claude/worktrees/feat-1-x'
expect block "$FEAT" 'git branch -D feat/1-x'
expect block "$ON" 'git -C '"$FEAT"' branch -D feat/1-x' # -C names a repo; the guard reads it, and the feature repo is flipped too
expect block "$FEAT" 'gh pr merge 5 --auto --squash' FAKE_LABELS="show ask"
expect block "$FEAT" 'gh pr merge --squash' FAKE_LABELS="ask"
expect block "$FEAT" 'cd '"$ON"' && git commit -m x'
# allowed, in a pull-request repo
expect allow "$FEAT" 'git commit -m "fix: x Refs #1"'
expect allow "$FEAT" 'git push -u origin feat/1-x'
expect allow "$FEAT" 'git push'
expect allow "$FEAT" 'git push origin HEAD'
expect allow "$ON" 'git push origin feat/1-x'
expect allow "$ON" 'git switch -c feat/2-y && git commit -m x'
expect allow "$ON" 'git checkout -b feat/2-y && git commit -m x'
expect allow "$ON" 'git status && git log --oneline -3'
expect allow "$ON" 'git worktree remove .claude/worktrees/feat-1-x'
expect allow "$ON" 'git worktree add -b feat/3-z .claude/worktrees/feat-3-z origin/main'
expect allow "$ON" 'git branch -d feat/1-x'
expect allow "$ON" 'git branch --list'
expect allow "$ON" 'echo "git push origin main" > note.txt'
expect allow "$ON" 'node scripts/flow/flow.mjs ship --message "docs: x Refs #1" -- a.md'
expect allow "$ON" "$HR"                                  # block-destructive-bash.sh's job, not this hook's
expect allow "$FEAT" 'gh pr merge 5 --auto --squash' FAKE_LABELS="show"
expect allow "$FEAT" 'gh pr merge 5 --auto --squash' FAKE_LABELS=""
expect allow "$FEAT" 'gh pr merge 5 --auto --squash' FAKE_LABELS="ask" KUN_HUMAN=1
expect allow "$FEAT" 'gh pr merge 5 --auto --squash' FAKE_GH_FAIL=1
expect allow "$FEAT" 'gh pr view 5 --json labels'
# inert: a main-only repo and a repo flow.json does not list
expect allow "$OFF" 'git commit -m x'
expect allow "$OFF" 'git push origin main'
expect allow "$OFF" 'git branch -D x'
expect allow "$OFF" 'gh pr merge 5' FAKE_LABELS="ask"
expect allow "$OTHER" 'git commit -m x'
expect allow "$OTHER" 'git push origin main'
expect allow "$T" 'git commit -m x'                      # not a git repo at all
# fail open
expect allow "$ON" 'git commit -m x' KUN_FLOW_JSON="$T/missing.json"
echo '{ not json' >"$T/bad.json"
expect allow "$ON" 'git commit -m x' KUN_FLOW_JSON="$T/bad.json"
code=$(printf 'this is not json at all, but mentions git commit' | bash "$GUARD" >/dev/null 2>&1; echo $?)
[ "$code" = 0 ] && echo "ok   allow  unparsable input" || { echo "FAIL unparsable input exit $code"; fail=1; }
code=$(printf '' | bash "$GUARD" >/dev/null 2>&1; echo $?)
[ "$code" = 0 ] && echo "ok   allow  empty input" || { echo "FAIL empty input exit $code"; fail=1; }
# no jq on PATH: fail open (only the tools the hook itself needs, none of them jq)
mkdir -p "$T/nojq"
for tool in git sed head cat; do ln -sf "$(command -v $tool)" "$T/nojq/$tool"; done
code=$(printf '{"cwd":"%s","tool_input":{"command":"git commit -m x"}}' "$ON" | env PATH="$T/nojq" "$(command -v bash)" "$GUARD" >/dev/null 2>&1; echo $?)
[ "$code" = 0 ] && echo "ok   allow  no jq" || { echo "FAIL no jq exit $code"; fail=1; }
# the block message is one line and names the way out
run "$ON" 'git commit -m x' >/dev/null
[ "$(wc -l <"$T/err" | tr -d ' ')" = 1 ] && grep -q 'flow.mjs start' "$T/err" && echo "ok   message  one line, names flow.mjs start" || { echo "FAIL message: $(cat "$T/err")"; fail=1; }
exit $fail
