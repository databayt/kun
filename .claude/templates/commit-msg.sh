#!/usr/bin/env bash
# commit-msg — no issue, no commit (databayt/kun#214). Installed by kun setup.sh into every
# databayt clone. The message must name an existing open (or just-closed) issue: Refs #N,
# Closes #N or databayt/<repo>#N. Create one with: node ~/kun/scripts/issues/ensure.mjs --help
gate="${KUN_DIR:-$HOME/kun}/scripts/issues/gate.mjs"
[ -f "$gate" ] && command -v node >/dev/null 2>&1 || exit 0
exec node "$gate" msg "$1"
