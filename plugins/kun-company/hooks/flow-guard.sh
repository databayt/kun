#!/usr/bin/env bash
# flow-guard.sh — PreToolUse(Bash): keeps a pull-request repo on its branches (databayt/kun#466).
#
# Inert unless .claude/flow.json lists the current repo as `pull-request` (every repo is `main-only`
# until its own flip), and it fails OPEN: no flow.json, no jq, unparsable input or any error → exit 0.
# In a pull-request repo it blocks (exit 2, one line on stderr naming the command to use instead):
#   git commit while on main · git push to main (also HEAD:main, and a bare push on main)
#   git worktree remove --force/-f · git branch -D
#   gh pr merge of a pull request labelled `ask`, unless KUN_HUMAN=1 (a person's own merge)
# A hard reset is block-destructive-bash.sh's, everywhere; it is not repeated here.
# Tests point it at their own flow.json with KUN_FLOW_JSON. Canonical copy in kun/.claude/hooks/.
# Written for bash 3.2 (macOS).

json="$(cat 2>/dev/null)"
case "$json" in *git*|*gh*) ;; *) exit 0 ;; esac                          # fast path: nothing to guard
command -v jq >/dev/null 2>&1 || exit 0
cmd="$(printf '%s' "$json" | jq -r '.tool_input.command // empty' 2>/dev/null)" || exit 0
[ -n "$cmd" ] || exit 0
cwd="$(printf '%s' "$json" | jq -r '.cwd // empty' 2>/dev/null)"
[ -n "$cwd" ] || cwd="$PWD"

flowfile="${KUN_FLOW_JSON:-${KUN_DIR:-$HOME/kun}/.claude/flow.json}"
[ -f "$flowfile" ] || exit 0

# where the command runs: `git -C <dir>` or `cd <dir> &&` wins over the session's cwd
dir="$cwd"
d="$(printf '%s' "$cmd" | sed -nE 's/.*git[[:space:]]+-C[[:space:]]+("[^"]+"|[^[:space:]]+).*/\1/p' | head -1)"
[ -n "$d" ] || d="$(printf '%s' "$cmd" | sed -nE 's/^[[:space:]]*cd[[:space:]]+("[^"]+"|[^[:space:]&;]+)[[:space:]]*(&&|;).*/\1/p' | head -1)"
d="${d%\"}"; d="${d#\"}"; d="${d/#\~/$HOME}"
if [ -n "$d" ]; then case "$d" in /*) dir="$d" ;; *) dir="$cwd/$d" ;; esac; fi
[ -d "$dir" ] || exit 0

url="$(git -C "$dir" remote get-url origin 2>/dev/null)" || exit 0
repo="$(printf '%s' "$url" | sed -nE 's#.*github\.com[:/]databayt/([A-Za-z0-9_.-]+)$#\1#p' | sed 's/\.git$//')"
[ -n "$repo" ] || exit 0
flow="$(jq -r --arg r "$repo" '.repos[$r].flow // "main-only"' "$flowfile" 2>/dev/null)" || exit 0
[ "$flow" = "pull-request" ] || exit 0                                    # inert: this repo is not flipped

branch="$(git -C "$dir" branch --show-current 2>/dev/null)"
block() { printf 'BLOCKED by flow-guard (%s is a pull-request repo): %s\n' "$repo" "$1" >&2; exit 2; }

# one statement per line: split on && || ; | and newlines
stmts="$(printf '%s' "$cmd" | sed -e 's/&&/\
/g' -e 's/||/\
/g' -e 's/;/\
/g' -e 's/|/\
/g')"

creates_branch=0
case "$cmd" in *"checkout -b"*|*"checkout -B"*|*"switch -c"*|*"switch -C"*) creates_branch=1 ;; esac

while IFS= read -r line; do
  # leading whitespace, ( and env assignments off; only statements that start with git or gh count
  line="$(printf '%s' "$line" | sed -E 's/^[[:space:](]+//; s/^([A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*[[:space:]]+)+//')"
  case "$line" in git\ *|gh\ *) ;; *) continue ;; esac
  read -ra t <<<"$line"
  # drop `git -C <dir>` and `git -c k=v`
  i=1; sub=""
  while [ "$i" -lt "${#t[@]}" ]; do
    case "${t[$i]}" in -C|-c) i=$((i + 2)); continue ;; -*) i=$((i + 1)); continue ;; *) sub="${t[$i]}"; break ;; esac
  done
  rest=("${t[@]:$((i + 1))}")
  if [ "${t[0]}" = git ]; then
    case "$sub" in
      commit)
        [ "$branch" = main ] && [ "$creates_branch" = 0 ] && block "git commit on main. Start a branch in its own worktree: node ~/kun/scripts/flow/flow.mjs start <issue>"
        ;;
      push)
        refs=(); for a in "${rest[@]}"; do case "$a" in -*) ;; *) refs+=("$a") ;; esac; done
        if [ "${#refs[@]}" -le 1 ]; then
          [ "$branch" = main ] && block "git push from main. Push your change branch and open a pull request: node ~/kun/scripts/flow/flow.mjs open"
        else
          for r in "${refs[@]:1}"; do
            dst="${r#+}"; dst="${dst##*:}"; dst="${dst#refs/heads/}"
            [ "$dst" = main ] && block "git push to main. Push the change branch and open a pull request: node ~/kun/scripts/flow/flow.mjs open"
            [ "$r" = HEAD ] && [ "$branch" = main ] && block "git push HEAD from main. Push your change branch: node ~/kun/scripts/flow/flow.mjs open"
          done
        fi
        ;;
      worktree)
        if [ "${rest[0]}" = remove ]; then
          for a in "${rest[@]}"; do
            case "$a" in --force|-f|-ff) block "git worktree remove --force can lose work. Use: node ~/kun/scripts/flow/flow.mjs finish <branch> (removes only a clean, merged worktree)" ;; esac
          done
        fi
        ;;
      branch)
        for a in "${rest[@]}"; do
          case "$a" in -D|-[a-zA-Z]*D*) block "git branch -D deletes unmerged work. Use: node ~/kun/scripts/flow/flow.mjs finish <branch> (git branch -d after the merge)" ;; esac
        done
        ;;
    esac
  elif [ "${t[0]}" = gh ] && [ "$sub" = pr ] && [ "${rest[0]}" = merge ]; then
    [ "${KUN_HUMAN:-}" = 1 ] && continue
    sel=""; rrepo=""; j=1
    while [ "$j" -lt "${#rest[@]}" ]; do
      case "${rest[$j]}" in -R|--repo) rrepo="${rest[$((j + 1))]}"; j=$((j + 2)); continue ;; --body|--subject|-b|-t|--match-head-commit|--author-email) j=$((j + 2)); continue ;; -*) ;; *) [ -n "$sel" ] || sel="${rest[$j]}" ;; esac
      j=$((j + 1))
    done
    ask="$(jq -r '.tiers.labels.ask // "ask"' "$flowfile" 2>/dev/null)"
    args=(pr view); [ -n "$sel" ] && args+=("$sel"); [ -n "$rrepo" ] && args+=(--repo "$rrepo")
    labels="$(cd "$dir" && gh "${args[@]}" --json labels --jq '[.labels[].name] | join(" ")' 2>/dev/null)" || continue
    case " $labels " in *" $ask "*) block "this pull request is tier ask: a person merges it (the human sets KUN_HUMAN=1). Say so and stop; never merge it yourself" ;; esac
  fi
done <<<"$stmts"
exit 0
