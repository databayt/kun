#!/bin/bash
# photocraft.sh — PhotoCraft (storytold/photocraft), kun's picture editor: layers, masks, real PSD
# files. Free, Apache/MIT, no licence. It edits pictures; it does not generate them.
#
#   photocraft.sh install|update   download the latest macOS release, verify (sha256 + gpg + Apple
#                                 notarization), install PhotoCraft.app + photocraft-cli
#   photocraft.sh version          installed vs latest
#   photocraft.sh mcp              MCP server, headless (no window) — the `photocraft` MCP entry
#   photocraft.sh bridge           MCP server driving the open desktop app — `photocraft-desktop`
#   photocraft.sh desktop [a.psd]  open the desktop app with the control channel on :9879
#
# The control token lives in Keychain (service databayt, account PHOTOCRAFT_CONTROL_TOKEN) and is
# generated on first use; desktop and bridge read the same one. MCP modes print nothing to stdout
# before exec — stdout is the JSON-RPC channel.
set -euo pipefail

REPO="storytold/photocraft"
APP="/Applications/PhotoCraft.app"
SHARE="$HOME/.local/share/photocraft-cli"
CLI="$HOME/.local/bin/photocraft-cli"
# 9876 and 9878 are Blender's, 9877 is FilmCraft's.
PORT="${PHOTOCRAFT_PORT:-9879}"
ARCH=$([ "$(uname -m)" = arm64 ] && echo aarch64 || echo x86_64) # half the size of the universal files
TEAM_ID="DJ6XS33FX8" # Learning Machines LLC — the Developer ID that signs the releases

token() {
  local t
  t=$(security find-generic-password -s databayt -a PHOTOCRAFT_CONTROL_TOKEN -w 2>/dev/null || true)
  if [ -z "$t" ]; then
    t=$(openssl rand -hex 32)
    printf 'add-generic-password -s databayt -a PHOTOCRAFT_CONTROL_TOKEN -w "%s" -U\n' "$t" | security -i >/dev/null 2>&1
  fi
  printf '%s' "$t"
}

installed() { [ -x "$CLI" ] && "$CLI" --version 2>/dev/null | awk '{print $2}' || echo none; }
latest() { gh release view -R "$REPO" --json tagName --jq .tagName | sed 's/^v//'; }

install() {
  local v dir mnt cli_dir signed
  v=$(latest)
  if [ "$(installed)" = "$v" ] && [ -d "$APP" ]; then echo "PhotoCraft $v already installed"; return; fi
  dir=$(mktemp -d); mnt="$dir/mnt"
  # Filled in now: at EXIT the function is over and its local names are gone.
  trap "hdiutil detach -quiet '$mnt' 2>/dev/null || true; rm -rf '$dir'" EXIT
  (cd "$dir" && gh release download "v$v" -R "$REPO" \
    -p "photocraft-$v-macos-$ARCH.dmg" -p "photocraft-cli-$v-macos-$ARCH.zip" \
    -p SHA256SUMS.txt -p SHA256SUMS.txt.asc -p release-signing-key.asc)
  (cd "$dir" && grep -E "macos-$ARCH\.(dmg|zip)$" SHA256SUMS.txt | shasum -a 256 -c -) || { echo "sha256 mismatch" >&2; exit 1; }
  if command -v gpg >/dev/null; then
    gpg --batch --import "$dir/release-signing-key.asc" 2>/dev/null
    gpg --batch --verify "$dir/SHA256SUMS.txt.asc" "$dir/SHA256SUMS.txt" 2>/dev/null \
      || { echo "gpg signature check failed" >&2; exit 1; }
  fi
  hdiutil attach -nobrowse -readonly -quiet "$dir/photocraft-$v-macos-$ARCH.dmg" -mountpoint "$mnt"
  spctl -a "$mnt/PhotoCraft.app" || { echo "PhotoCraft.app is not notarized" >&2; exit 1; }
  rm -rf "$APP"; ditto "$mnt/PhotoCraft.app" "$APP"
  unzip -q -o "$dir/photocraft-cli-$v-macos-$ARCH.zip" -d "$dir/cli"
  cli_dir="$dir/cli/photocraft-cli-$v-macos-$ARCH"
  # Read first, then searched: under pipefail, `grep -q` leaving early can fail a good signature.
  signed=$(codesign -dv "$cli_dir/photocraft-cli" 2>&1)
  [[ "$signed" == *"TeamIdentifier=$TEAM_ID"* ]] \
    || { echo "photocraft-cli is not signed by $TEAM_ID" >&2; exit 1; }
  rm -rf "$SHARE"; mkdir -p "$SHARE" "$(dirname "$CLI")"; ditto "$cli_dir" "$SHARE"
  ln -sf "$SHARE/photocraft-cli" "$CLI"
  echo "PhotoCraft $v installed: $APP + $CLI"
}

case "${1:-help}" in
  install|update) install ;;
  version) echo "installed $(installed) · latest $(latest)" ;;
  # It refuses to start without folders it may read and write: the media library, and nothing else.
  mcp) shift; exec "$CLI" mcp --headless --automation-read-root "$HOME/media" --automation-write-root "$HOME/media" "$@" ;;
  bridge)
    PHOTOCRAFT_CONTROL_TOKEN=$(token); export PHOTOCRAFT_CONTROL_TOKEN
    exec "$CLI" mcp --bridge "127.0.0.1:$PORT" ;;
  desktop)
    shift
    PHOTOCRAFT_CONTROL_TOKEN=$(token); export PHOTOCRAFT_CONTROL_TOKEN
    nohup "$APP/Contents/MacOS/PhotoCraft" --control "$PORT" "$@" >/dev/null 2>&1 &
    echo "PhotoCraft desktop up, control channel 127.0.0.1:$PORT (MCP: photocraft-desktop)" ;;
  *) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//' ;;
esac
