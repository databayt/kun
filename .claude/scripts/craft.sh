#!/bin/bash
# craft.sh — the ArtCraft family's free editors (storytold/*, Apache/MIT, no licence), one installer for all.
# FilmCraft is older here and has its own script, filmcraft.sh.
#
#   craft.sh photocraft|soundcraft|effectcraft install|update   download the latest macOS release, verify (sha256 +
#                                                               gpg + Apple notarization), install the app and its CLI
#   craft.sh <app> version                                      installed vs latest
#   craft.sh <app> mcp                                          MCP server, no window, inside ~/media only
#
# They edit; none of them generates. The MCP mode prints nothing before exec: stdout is the JSON-RPC channel.
set -euo pipefail

app="${1:-}"
case "$app" in
  photocraft) NAME=PhotoCraft ;;
  soundcraft) NAME=SoundCraft ;;
  effectcraft) NAME=EffectCraft ;;
  *) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
REPO="storytold/$app"
APP="/Applications/$NAME.app"
SHARE="$HOME/.local/share/$app-cli"
CLI="$HOME/.local/bin/$app-cli"
TEAM_ID="DJ6XS33FX8" # Learning Machines LLC — the Developer ID that signs the releases

installed() { [ -x "$CLI" ] && "$CLI" --version 2>/dev/null | awk '{print $2}' || echo none; }
latest() { gh release view -R "$REPO" --json tagName --jq .tagName | sed 's/^v//'; }

install() {
  local v dir mnt cli_dir signed names arch
  v=$(latest)
  if [ "$(installed)" = "$v" ] && [ -d "$APP" ]; then echo "$NAME $v already installed"; return; fi
  # This Mac's own build is half the size; a release that has none gets the universal one.
  names=$(gh release view "v$v" -R "$REPO" --json assets --jq '.assets[].name')
  arch=$([ "$(uname -m)" = arm64 ] && echo aarch64 || echo x86_64)
  [[ "$names" == *"$app-$v-macos-$arch.dmg"* && "$names" == *"$app-cli-$v-macos-$arch.zip"* ]] || arch=universal
  dir=$(mktemp -d); mnt="$dir/mnt"
  # Filled in now: at EXIT the function is over and its local names are gone.
  trap "hdiutil detach -quiet '$mnt' 2>/dev/null || true; rm -rf '$dir'" EXIT
  (cd "$dir" && gh release download "v$v" -R "$REPO" \
    -p "$app-$v-macos-$arch.dmg" -p "$app-cli-$v-macos-$arch.zip" \
    -p SHA256SUMS.txt -p SHA256SUMS.txt.asc -p release-signing-key.asc)
  (cd "$dir" && grep -E "macos-$arch\.(dmg|zip)$" SHA256SUMS.txt | shasum -a 256 -c -) || { echo "sha256 mismatch" >&2; exit 1; }
  if command -v gpg >/dev/null; then
    gpg --batch --import "$dir/release-signing-key.asc" 2>/dev/null
    gpg --batch --verify "$dir/SHA256SUMS.txt.asc" "$dir/SHA256SUMS.txt" 2>/dev/null \
      || { echo "gpg signature check failed" >&2; exit 1; }
  fi
  unzip -q -o "$dir/$app-cli-$v-macos-$arch.zip" -d "$dir/cli"
  cli_dir="$dir/cli/$app-cli-$v-macos-$arch"
  # Read first, then searched: under pipefail, `grep -q` leaving early can fail a good signature.
  signed=$(codesign -dv "$cli_dir/$app-cli" 2>&1)
  [[ "$signed" == *"TeamIdentifier=$TEAM_ID"* ]] || { echo "$app-cli is not signed by $TEAM_ID" >&2; exit 1; }
  hdiutil attach -nobrowse -readonly -quiet "$dir/$app-$v-macos-$arch.dmg" -mountpoint "$mnt"
  spctl -a "$mnt/$NAME.app" || { echo "$NAME.app is not notarized" >&2; exit 1; }
  # Both are proven: only now is an older copy replaced.
  rm -rf "$APP"; ditto "$mnt/$NAME.app" "$APP"
  rm -rf "$SHARE"; mkdir -p "$SHARE" "$(dirname "$CLI")"; ditto "$cli_dir" "$SHARE"
  ln -sf "$SHARE/$app-cli" "$CLI"
  echo "$NAME $v installed: $APP + $CLI"
}

case "${2:-}" in
  install|update) install ;;
  version) echo "installed $(installed) · latest $(latest)" ;;
  mcp)
    shift 2
    # SoundCraft's has no window mode to switch off, and refuses the word.
    headless=--headless; [ "$app" = soundcraft ] && headless=
    exec "$CLI" mcp ${headless:+"$headless"} --automation-read-root "$HOME/media" --automation-write-root "$HOME/media" "$@" ;;
  *) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
