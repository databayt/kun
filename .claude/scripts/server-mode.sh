#!/bin/bash
# server-mode.sh — one name for "this computer works as a quiet server", whatever the system.
#
#   bash server-mode.sh status [--json] | apply [--minutes N] [--message] [--dry-run] | rollback [--dry-run]
#
# It only picks the script that does the work and hands the arguments over:
#   macOS    keepawake-admin.sh       (pmset, behind the macOS password dialog)
#   Linux    server-mode-linux.sh     (systemd-logind, behind the desktop's own prompt)
#   Windows  server-mode.ps1          (powercfg), reached through PowerShell, also from Git Bash
# The readiness step `server.mode` and the Kun app's Settings use the same three scripts.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
case "$(uname -s)" in
    Darwin) exec /bin/bash "$DIR/keepawake-admin.sh" "$@" ;;
    Linux) exec bash "$DIR/server-mode-linux.sh" "$@" ;;
    MINGW* | MSYS* | CYGWIN*)
        ps1="$DIR/server-mode.ps1"
        command -v cygpath >/dev/null 2>&1 && ps1="$(cygpath -w "$ps1")"
        exec powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$ps1" "$@" ;;
    *) echo "server-mode: no script for $(uname -s) yet"; exit 0 ;;
esac
