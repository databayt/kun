#!/bin/sh
# Build ~/Applications/KunTeamReader.app from wa-copy.swift — the one app that is granted
# Full Disk Access so launchd can copy the team's WhatsApp group. Signed with the stable
# "Kun Dev Signing" identity (same as machine/scripts/dev-sign-run.sh) so the permission
# survives rebuilds; ad-hoc fallback prints a warning (the grant is then lost on each rebuild).
set -e
here=$(cd "$(dirname "$0")" && pwd)
app="$HOME/Applications/KunTeamReader.app"
id="${KUN_DEV_SIGN_IDENTITY:-Kun Dev Signing}"
mkdir -p "$app/Contents/MacOS"
swiftc -O "$here/wa-copy.swift" -o "$app/Contents/MacOS/KunTeamReader"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>org.databayt.kun.team-reader</string>
  <key>CFBundleName</key><string>KunTeamReader</string>
  <key>CFBundleExecutable</key><string>KunTeamReader</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSUIElement</key><true/>
</dict></plist>
PLIST
hash=$(security find-certificate -c "$id" -Z 2>/dev/null | awk '/SHA-1/{print $3; exit}')
if [ -n "$hash" ] && codesign --force --sign "$hash" --identifier org.databayt.kun.team-reader "$app" >/dev/null 2>&1; then
  echo "signed with \"$id\""
else
  codesign --force --sign - --identifier org.databayt.kun.team-reader "$app" >/dev/null 2>&1
  echo "WARNING: \"$id\" unavailable; signed ad-hoc. Full Disk Access must be granted again after every rebuild." >&2
fi
echo "built $app"
