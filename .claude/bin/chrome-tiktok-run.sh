#!/bin/bash
# chrome-tiktok-run.sh — the TikTok jobs' OWN Chrome, under launchd (com.databayt.tiktok-chrome).
#
# Why it exists (2026-11-30): the TikTok jobs used to drive the session vault (:9222), which is also
# Abdout's own browser and holds two profiles. browser.contexts()[0] is whichever profile he used last,
# so on 11-23 the jobs slid from the logged-in "databayt" profile into "Your Chrome" and every run
# since read as "logged out — scan the QR"; and their context.newPage() calls put tabs in his window.
# This Chrome has ONE profile, nobody uses it by hand, and it is headless: it cannot change profile
# and it cannot show a window.
#
#   bash chrome-tiktok-run.sh [port] [profile]      # normally launchd runs it (chrome-tiktok-agent.sh)
#
# TIKTOK_CHROME_MODE=hidden — the escape hatch if TikTok ever challenges headless: the same profile,
# headed but started hidden (open -g -j -n), still separate from Abdout's Chrome and never focused.
# The scripts use hidden targets either way (mkan scripts/crm/tiktok-browser.ts).
#
# Exit: Chrome's own exit code in headless (launchd restarts a crash); in hidden mode 1 on a crash,
# 0 on a normal quit — the same contract as chrome-session-run.sh.
PORT="${1:-9223}"
PROFILE="${2:-$HOME/.claude/chrome-tiktok-profile}"
MODE="${TIKTOK_CHROME_MODE:-headless}"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

if [ "$PORT" = "9222" ]; then echo "$(date '+%F %T') refused: 9222 is the session vault" >&2; exit 0; fi
case "$PROFILE" in *chrome-debug-profile*) echo "$(date '+%F %T') refused: that is the vault profile" >&2; exit 0;; esac
[ -x "$CHROME" ] || { echo "$(date '+%F %T') Google Chrome not found" >&2; exit 1; }
mkdir -p "$PROFILE"

# Already up on this port (a hand run, or launchd raced us): nothing to do but stay alive with it.
main_pid() { ps -axo pid=,command= | awk -v port="$PORT" 'index($0, "--remote-debugging-" "port=" port " ") { if (!index($0, "--type=") && !index($0, "chrome-tiktok-run")) { print $1; exit } }'; }

# The real desktop UA, so the site sees the same browser the vault is — headless Chrome otherwise says "HeadlessChrome".
MAJOR="$("$CHROME" --version 2>/dev/null | sed -E 's/[^0-9]*([0-9]+)\..*/\1/')"
UA="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${MAJOR:-158}.0.0.0 Safari/537.36"

FLAGS=(
  --remote-debugging-port="$PORT" '--remote-allow-origins=*'
  --user-data-dir="$PROFILE" --profile-directory=Default
  --no-first-run --no-default-browser-check --password-store=basic
  --user-agent="$UA" --lang=en-US --window-size=1440,900 --log-level=3
  --mute-audio  # TikTok autoplays with sound; this Chrome must never be heard (11-30)
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling
)

if [ -z "$(main_pid)" ]; then
  if ! pgrep -f -- "--user-data-dir=$PROFILE" >/dev/null 2>&1; then
    rm -f "$PROFILE/SingletonLock" "$PROFILE/SingletonCookie" "$PROFILE/SingletonSocket"
  fi
  if [ "$MODE" = headless ]; then
    echo "$(date '+%F %T') tiktok chrome up on :$PORT, headless"
    exec "$CHROME" --headless=new "${FLAGS[@]}" about:blank
  fi
  /usr/bin/open -g -j -n -a "Google Chrome" --args "${FLAGS[@]}"
fi
pid=""
for _ in $(seq 1 40); do pid="$(main_pid)"; [ -n "$pid" ] && break; sleep 1; done
[ -n "$pid" ] || { echo "$(date '+%F %T') tiktok chrome did not start on :$PORT"; exit 1; }
echo "$(date '+%F %T') tiktok chrome up on :$PORT (pid $pid, $MODE)"
while kill -0 "$pid" 2>/dev/null; do sleep 5; done
if grep -q '"exit_type":"Crashed"' "$PROFILE/Default/Preferences" 2>/dev/null; then
  echo "$(date '+%F %T') tiktok chrome crashed — launchd restarts it"; exit 1
fi
echo "$(date '+%F %T') tiktok chrome quit normally"; exit 0
