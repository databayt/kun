#!/usr/bin/env bash
# issue-gate.sh — PreToolUse(Bash): no issue, no commit (databayt/kun#214). No escape.
#
# A `git commit` in a databayt clone whose message names no existing, open (or just-closed)
# issue is blocked (exit 2; the reason goes back to the model with the ensure.mjs command that
# fixes it). Attended and unattended runs alike. The check itself is scripts/issues/gate.mjs —
# the same one the git commit-msg hook runs, so people and other CLIs meet the same rule.
# Installed at ~/.claude/hooks/issue-gate.sh; canonical copy in kun.
json="$(cat)"
case "$json" in *commit*) ;; *) exit 0 ;; esac          # fast path: no commit, no node
gate="${KUN_DIR:-$HOME/kun}/scripts/issues/gate.mjs"
[ -f "$gate" ] && command -v node >/dev/null 2>&1 || exit 0   # no kun clone: the commit-msg hook and the audit still hold
printf '%s' "$json" | node "$gate" hook
