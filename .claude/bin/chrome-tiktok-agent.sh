#!/bin/bash
# chrome-tiktok-agent.sh — keep the TikTok jobs' own Chrome (chrome-tiktok-run.sh, :9223) alive under launchd.
#
#   chrome-tiktok-agent.sh install     # write + load com.databayt.tiktok-chrome
#   chrome-tiktok-agent.sh uninstall   # unload + remove it, stop that Chrome (never the vault)
#   chrome-tiktok-agent.sh status
#
# Never touches the session vault (:9222). Log: ~/.claude/chrome-tiktok.log.
# Set TIKTOK_CHROME_MODE=hidden at install time to run it headed-but-hidden instead of headless.
set -e
LABEL="com.databayt.tiktok-chrome"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
PORT=9223
PROFILE="$HOME/.claude/chrome-tiktok-profile"
LOG="$HOME/.claude/chrome-tiktok.log"
RUNNER="$HOME/.claude/bin/chrome-tiktok-run.sh"
MODE="${TIKTOK_CHROME_MODE:-headless}"

case "${1:-status}" in
  install)
    mkdir -p "$HOME/Library/LaunchAgents" "$PROFILE"
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${RUNNER}</string>
    <string>${PORT}</string>
    <string>${PROFILE}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>TIKTOK_CHROME_MODE</key><string>${MODE}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict><key>SuccessfulExit</key><false/></dict>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${LOG}</string>
  <key>StandardErrorPath</key><string>${LOG}</string>
</dict>
</plist>
EOF
    launchctl unload "$PLIST" 2>/dev/null || true
    launchctl load "$PLIST"
    for _ in $(seq 1 20); do curl -sf -m 1 "http://127.0.0.1:${PORT}/json/version" >/dev/null 2>&1 && break; sleep 1; done
    echo "Loaded ${LABEL} — TikTok Chrome on :${PORT} (${MODE}). Log in once: cd ~/mkan && pnpm tt:login --from-vault"
    ;;
  uninstall)
    launchctl unload "$PLIST" 2>/dev/null || true
    rm -f "$PLIST"
    pkill -f -- "--user-data-dir=${PROFILE}" 2>/dev/null || true
    echo "Removed ${LABEL} and stopped the TikTok Chrome."
    ;;
  status)
    launchctl list | grep -q "$LABEL" && echo "agent: LOADED" || echo "agent: not loaded"
    curl -sf -m 1 "http://127.0.0.1:${PORT}/json/version" >/dev/null 2>&1 && echo "chrome: RUNNING on :${PORT}" || echo "chrome: down"
    ;;
  *) echo "usage: chrome-tiktok-agent.sh {install|uninstall|status}"; exit 1;;
esac
