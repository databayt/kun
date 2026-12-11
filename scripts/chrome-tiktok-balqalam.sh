#!/bin/bash
# chrome-tiktok-balqalam.sh — Balqalam's OWN TikTok Chrome, under launchd (com.databayt.tiktok-chrome-balqalam).
#
# Rule (kun#362): each long-lived login gets its own Chrome profile and its own port. mkan's TikTok Chrome is
# :9223 (com.databayt.tiktok-chrome); Balqalam is :9224 with a profile of its own, headless, no window. This
# wrapper only pins the port and profile and refuses the neighbours' — the launch itself is the shared runner
# (kun .claude/bin/chrome-tiktok-run.sh, installed at ~/.claude/bin), the same one mkan's agent runs.
#
#   bash chrome-tiktok-balqalam.sh        # normally launchd runs it
#
# Sign in once, by a person: node ~/kun/scripts/tiktok-chrome-login.mjs --brand balqalam
PORT=9224
PROFILE="${TIKTOK_BALQALAM_PROFILE:-$HOME/.claude/chrome-tiktok-balqalam-profile}"
RUNNER="$HOME/.claude/bin/chrome-tiktok-run.sh"

case "$PROFILE" in
  *chrome-tiktok-profile|*chrome-tiktok-profile/*|*chrome-debug-profile*)
    echo "$(date '+%F %T') refused: $PROFILE is another login's profile" >&2; exit 0;;
esac
[ -f "$RUNNER" ] || { echo "$(date '+%F %T') missing $RUNNER (kun setup.sh installs it)" >&2; exit 1; }
exec /bin/bash "$RUNNER" "$PORT" "$PROFILE"
