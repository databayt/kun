#!/bin/sh
# Kun desktop app — one-line install, no "unknown developer" prompt.
#
#   curl -fsSL https://kun.databayt.org/install.sh | sh
#
# Why no prompt: browsers tag downloads with the quarantine attribute, and Gatekeeper
# only checks tagged files. curl does not tag, so the app opens like any other.
# Never uses sudo. KUN_DRY_RUN=1 prints the steps and touches nothing.
set -eu

BASE="${KUN_BASE_URL:-https://kun.databayt.org}"
DRY="${KUN_DRY_RUN:-0}"

say() { printf '==> %s\n' "$*"; }
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }
run() {
  if [ "$DRY" = "1" ]; then printf '[dry-run] %s\n' "$*"; else "$@"; fi
}

TMP=""
MNT=""
cleanup() {
  if [ -n "$MNT" ] && [ -d "$MNT" ]; then
    hdiutil detach "$MNT" -quiet -force >/dev/null 2>&1 || true
  fi
  if [ -n "$TMP" ] && [ -d "$TMP" ]; then rm -rf "$TMP"; fi
}
trap cleanup EXIT INT TERM HUP

[ "$DRY" = "1" ] || command -v curl >/dev/null 2>&1 || fail "curl is required."

make_tmp() {
  if [ "$DRY" = "1" ]; then TMP="/tmp/kun-install.DRYRUN"; return; fi
  TMP="$(mktemp -d "${TMPDIR:-/tmp}/kun-install.XXXXXX")"
}

# The executable inside Kun.app is not called "Kun", so match on the bundle path.
kun_running() { pgrep -f 'Kun\.app/Contents/MacOS/' >/dev/null 2>&1; }

install_mac() {
  say "Installing Kun for macOS"
  make_tmp
  DMG="$TMP/Kun-mac.dmg"
  MNT="$TMP/mnt"

  say "Downloading Kun"
  run curl -fSL --progress-bar -o "$DMG" "$BASE/download/mac"

  say "Opening the disk image"
  run mkdir -p "$MNT"
  run hdiutil attach "$DMG" -nobrowse -quiet -noverify -mountpoint "$MNT"
  if [ "$DRY" != "1" ] && [ ! -d "$MNT/Kun.app" ]; then
    fail "Kun.app was not found in the disk image."
  fi

  # Quit a running Kun so the files can be replaced.
  if [ "$DRY" = "1" ]; then
    printf '[dry-run] quit Kun if running (osascript), wait up to 15s\n'
  elif kun_running; then
    say "Quitting the running Kun"
    osascript -e 'tell application "Kun" to quit' >/dev/null 2>&1 || true
    i=0
    while kun_running && [ "$i" -lt 30 ]; do
      sleep 0.5
      i=$((i + 1))
    done
    if kun_running; then
      fail "Kun is still running. Quit it and run this command again."
    fi
  fi

  # /Applications when this user can write there, otherwise ~/Applications. No sudo.
  DEST="/Applications"
  if [ ! -w "$DEST" ]; then
    DEST="$HOME/Applications"
    say "/Applications is not writable; using $DEST"
    run mkdir -p "$DEST"
  fi
  APP="$DEST/Kun.app"
  if [ -e "$APP" ] && [ "$DRY" != "1" ] && [ ! -w "$DEST" ]; then
    fail "Cannot replace $APP without administrator rights."
  fi

  say "Installing to $APP"
  run rm -rf "$APP"
  run ditto "$MNT/Kun.app" "$APP"
  # Belt and braces: nothing should be tagged, but clear it if something is.
  run xattr -dr com.apple.quarantine "$APP"

  say "Cleaning up"
  run hdiutil detach "$MNT" -quiet
  [ "$DRY" = "1" ] || MNT=""

  say "Opening Kun"
  run open "$APP"
  say "Done. Kun updates itself from now on."
}

install_linux() {
  say "Installing Kun for Linux"
  case "$(uname -m)" in
    x86_64 | amd64) ;;
    *) fail "Only x86_64 Linux is published for now ($(uname -m) is not)." ;;
  esac
  BIN="$HOME/.local/bin"
  APPS="$HOME/.local/share/applications"
  run mkdir -p "$BIN" "$APPS"

  say "Downloading Kun"
  make_tmp
  run curl -fSL --progress-bar -o "$TMP/kun" "$BASE/download/linux-appimage"
  run chmod +x "$TMP/kun"
  run mv -f "$TMP/kun" "$BIN/kun"

  say "Adding Kun to the applications menu"
  if [ "$DRY" = "1" ]; then
    printf '[dry-run] write %s/kun.desktop\n' "$APPS"
  else
    cat >"$APPS/kun.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Kun
Comment=Kun desktop app
Exec=$BIN/kun
Terminal=false
Categories=Development;Utility;
DESKTOP
  fi

  case ":$PATH:" in
    *":$BIN:"*) ;;
    *) say "Add $BIN to your PATH to run 'kun' from a terminal." ;;
  esac
  say "Done. Open Kun from your applications menu, or run: $BIN/kun"
}

case "$(uname -s)" in
  Darwin) install_mac ;;
  Linux) install_linux ;;
  *)
    printf 'This installer is for macOS and Linux.\n' >&2
    printf 'On Windows, open PowerShell and run:\n' >&2
    printf '  irm %s/install-app.ps1 | iex\n' "$BASE" >&2
    printf 'Or download from %s/download\n' "$BASE" >&2
    exit 1
    ;;
esac
