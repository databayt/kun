#!/bin/bash
# tick.sh   the report judge while Kun is closed (databayt/kun#373).
#
# launchd starts it every ten minutes and it looks once a minute for nine of them, so a report is judged within about a
# minute whether the app is open or not. When the app is open both take the same lock, so a report is judged once.
# Kun older than 0.3.19 does not know --reports-tick and would open its window: then this does nothing.
set -u
APP=${KUN_APP:-/Applications/Kun.app}
NEED=0.3.19
v=$(defaults read "$APP/Contents/Info" CFBundleShortVersionString 2>/dev/null) || { echo "Kun is not installed"; exit 0; }
[ "$(printf '%s\n%s\n' "$NEED" "$v" | sort -V | head -1)" = "$NEED" ] || { echo "Kun $v cannot judge without its window yet"; exit 0; }
for i in 1 2 3 4 5 6 7 8 9; do
    out=$("$APP/Contents/MacOS/machine" --reports-tick 2>/dev/null)
    code=$?
    [ "$code" = 2 ] && { echo "the loop is off here"; exit 0; }
    # quiet unless something happened
    case $out in *'"judged":0'*'"errors":[]'*) ;; *) echo "$(date '+%F %T') $out" ;; esac
    [ "$i" = 9 ] || sleep 60
done
