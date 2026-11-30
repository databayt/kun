#!/bin/bash
# keepawake-admin.sh — the one admin step that makes this Mac an always-on server.
#
#   bash keepawake-admin.sh apply [--minutes N] [--message] [--dry-run]
#                                      macOS asks for the owner's password in its own dialog
#   bash keepawake-admin.sh rollback [--dry-run]
#                                      put back what THIS machine had before (same dialog)
#   bash keepawake-admin.sh status [--json]
#                                      what is set now (no password); --json is what the Kun app reads
#   --dry-run prints what would change and asks for nothing.
#
# Why a dialog and not sudo in a terminal: the owner authenticates to macOS directly, so the
# password never passes through a script or an agent. `apply` and `rollback` re-run this file
# as root through `osascript … with administrator privileges`.
#
# What apply changes (measured before, 2026-11-14: displaysleep 180 on both sources, battery
# lowpowermode 0 / powernap 1 / tcpkeepalive 1, automatic macOS installs ON, no lock message):
#   /etc/sudoers.d/kun-pmset   lets the presence loop run exactly `pmset -a disablesleep 0|1`
#                              without a password (devices.sh decides when — see its header)
#   pmset -a displaysleep N    the display goes dark after N idle minutes; the Mac itself stays
#                              awake. N is, in order: --minutes, this machine's own choice
#                              (~/.kun/machine/settings.json → server.minutes, set in the Kun
#                              app), engine.json → devices.power.display_minutes, then 10
#   pmset -b lowpowermode 1 powernap 0 tcpkeepalive 0
#                              on battery: stretch a power cut, and stop the 15-minute dark
#                              wakes that drained 4% to 1% while it slept
#   AutomaticallyInstallMacOSUpdates = false
#                              updates still download and security responses still install;
#                              macOS no longer restarts the Mac to install a release by itself
#   LoginwindowText            off by default (2026-11-30: no note on the lock screen). With
#                              --message, the machine's server.message, or engine.json →
#                              devices.power.lock_message, the lock screen says the Mac is awake
#                              and working; without it, apply removes a line that is there
# The sudoers file is written to a temp file and checked with `visudo -cf` first: a bad file
# in sudoers.d breaks every sudo.
#
# Rollback is this machine's own. The first apply on a machine saves what it had (the display and
# battery values, the update switch, a lock-screen line) in a root-owned file under
# /Library/Application Support/Kun, and rollback restores exactly that. A machine set up before
# this existed has no saved state: it gets the values measured on the owner's Mac on 2026-11-14.
#
# Display dark is not the same as awake. What keeps the Mac awake with the lid shut is the presence
# loop in devices.sh, which uses the sudoers rule above. apply arms that loop when it is not armed
# yet and remembers that it did, so rollback disarms it only then.
set -u

SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
ENGINE="$(cd "$(dirname "$0")/.." && pwd)/engine.json"
RULE=/etc/sudoers.d/kun-pmset
SU=/Library/Preferences/com.apple.SoftwareUpdate
LW=/Library/Preferences/com.apple.loginwindow
MESSAGE="Kun server — awake and working. Unlock; do not restart."
BEFORE_DIR="/Library/Application Support/Kun"
BEFORE="$BEFORE_DIR/server-before"            # root-owned: what this machine had before the first apply
BEFORE_TEXT="$BEFORE_DIR/server-before.message"
PRESENCE_LABEL="com.databayt.presence"
DEVICES="$HOME/.claude/scripts/devices.sh"    # the presence loop runs from here (setup.sh installs it)
ARMED_BY_US="$HOME/.kun/machine/server-presence"

MACHINE_SETTINGS="$HOME/.kun/machine/settings.json"
OPT_MINUTES=""
OPT_MESSAGE=""
OPT_DRY=""
OPT_JSON=""
USAGE="usage: keepawake-admin.sh apply [--minutes N] [--message] [--dry-run] | rollback [--dry-run] | status [--json]"

whole_minutes() {  # 1..180, digits only; anything else is no answer
    case "$1" in '' | *[!0-9]*) return 1 ;; esac
    [ "$1" -ge 1 ] && [ "$1" -le 180 ]
}

digits() { case "$1" in '' | *[!0-9]*) return 1 ;; esac; }

display_minutes() {  # --minutes, then this machine's own choice, then the engine's policy, then 10
    local v="$OPT_MINUTES"
    if ! whole_minutes "$v" && command -v jq >/dev/null 2>&1; then
        v="$(jq -r '.server.minutes // empty' "$MACHINE_SETTINGS" 2>/dev/null)"
        whole_minutes "$v" || v="$(jq -r '.devices.power.display_minutes // empty' "$ENGINE" 2>/dev/null)"
    fi
    whole_minutes "$v" || v=10
    echo "$v"
}

lock_message() {  # 1 = write the lock-screen line, 0 = none (and remove one that is there)
    [ "$OPT_MESSAGE" = 1 ] && { echo 1; return; }
    local v=""
    if command -v jq >/dev/null 2>&1; then
        v="$(jq -r '.server.message // empty' "$MACHINE_SETTINGS" 2>/dev/null)"
        [ -n "$v" ] || v="$(jq -r '.devices.power.lock_message // empty' "$ENGINE" 2>/dev/null)"
    fi
    [ "$v" = true ] && echo 1 || echo 0
}

pm() {  # pm <"AC Power"|"Battery Power"> <key> — one value from `pmset -g custom` (empty on a Mac with no battery)
    pmset -g custom 2>/dev/null | awk -v sec="$1:" -v key="$2" '/^[^ ]/ {on = ($0 == sec)} on && $1 == key {print $2; exit}'
}

auto_install() { /usr/bin/defaults read "$SU" AutomaticallyInstallMacOSUpdates 2>/dev/null; }
presence_armed() { launchctl list 2>/dev/null | awk '{print $3}' | grep -qx "$PRESENCE_LABEL"; }
before_value() { /usr/bin/awk -F= -v k="$1" '$1 == k {print $2; exit}' "$BEFORE" 2>/dev/null; }

as_admin() {  # as_admin <mode> — the same file, as root, behind the macOS password dialog
    [ "$(uname -s)" = Darwin ] || { echo "keepawake-admin: macOS only"; exit 0; }
    # The path and the user name are pasted into an AppleScript string that runs as root: a quote,
    # a backslash, a dollar or a backtick in either could add a command, so those are refused.
    case "$SELF$(id -un)" in
        *\'* | *\"* | *\\* | *\$* | *\`*) echo "keepawake-admin: refused — the script's path or the user name holds a quote, a backslash or a dollar"; return 1 ;;
    esac
    /usr/bin/osascript -e "do shell script \"/bin/bash '$SELF' $1-root '$(id -un)' '$(display_minutes)' '$(lock_message)'\" with administrator privileges with prompt \"Kun: set this Mac up as an always-on server ($1).\"" 2>&1
}

status() {
    echo "sudoers rule      $([ -f "$RULE" ] && echo "installed ($RULE)" || echo "not installed")"
    echo "sleep disabled    $(ioreg -rd1 -c IOPMrootDomain 2>/dev/null | grep -q '"SleepDisabled" = Yes' && echo yes || echo no)"
    echo "display sleep     mains $(pm 'AC Power' displaysleep) min · battery $(pm 'Battery Power' displaysleep) min"
    echo "on battery        lowpowermode $(pm 'Battery Power' lowpowermode) · powernap $(pm 'Battery Power' powernap) · tcpkeepalive $(pm 'Battery Power' tcpkeepalive)"
    echo "macOS auto-install $(auto_install | sed 's/^1$/ON — macOS can restart the Mac by itself/; s/^0$/off/')"
    echo "lock message      $(defaults read "$LW" LoginwindowText 2>/dev/null || echo "none")"
    echo "presence loop     $(presence_armed && echo "armed (keeps the Mac awake by the rule above)" || echo "not armed — the display rule is set, but nothing keeps the Mac awake")"
    echo "saved before      $([ -f "$BEFORE" ] && echo "yes — rollback restores this machine's own values" || echo "no — rollback uses the values of 2026-11-14")"
    echo "power now         $(pmset -g batt | head -1 | sed "s/Now drawing from //; s/'//g") · $(pmset -g batt | grep -Eo '[0-9]+%' | head -1)"
}

num_or_null() { digits "$1" && echo "$1" || echo null; }
yes_no() { "$@" && echo true || echo false; }

status_json() {  # one object, no jq needed; the Kun app's Settings reads it
    if [ "$(uname -s)" != Darwin ]; then
        printf '{"os":"%s","supported":false}\n' "$(uname -s | tr '[:upper:]' '[:lower:]')"
        return 0
    fi
    local lock auto src pct
    lock="$(defaults read "$LW" LoginwindowText >/dev/null 2>&1 && echo true || echo false)"
    case "$(auto_install)" in 1) auto=true ;; 0) auto=false ;; *) auto=null ;; esac
    src="$(pmset -g batt | head -1 | sed "s/Now drawing from //; s/'//g")"
    pct="$(pmset -g batt | grep -Eo '[0-9]+%' | head -1 | tr -d '%')"
    printf '{"os":"mac","supported":true,"applied":%s,"sleep_disabled":%s,"display_minutes":{"mains":%s,"battery":%s},"battery":{"lowpowermode":%s,"powernap":%s,"tcpkeepalive":%s},"auto_install":%s,"lock_message":%s,"presence":%s,"saved_before":%s,"power":"%s","percent":%s,"wants":{"minutes":%s,"message":%s}}\n' \
        "$([ -f "$RULE" ] && echo true || echo false)" \
        "$(ioreg -rd1 -c IOPMrootDomain 2>/dev/null | grep -q '"SleepDisabled" = Yes' && echo true || echo false)" \
        "$(num_or_null "$(pm 'AC Power' displaysleep)")" "$(num_or_null "$(pm 'Battery Power' displaysleep)")" \
        "$(num_or_null "$(pm 'Battery Power' lowpowermode)")" "$(num_or_null "$(pm 'Battery Power' powernap)")" "$(num_or_null "$(pm 'Battery Power' tcpkeepalive)")" \
        "$auto" "$lock" "$(yes_no presence_armed)" "$([ -f "$BEFORE" ] && echo true || echo false)" \
        "$(printf '%s' "$src" | tr -d '"\\')" "$(num_or_null "$pct")" \
        "$(display_minutes)" "$([ "$(lock_message)" = 1 ] && echo true || echo false)"
}

dry_apply() {
    echo "apply (dry run: nothing is changed and no password is asked)"
    echo "  sudoers rule      install $RULE: $(id -un) may run exactly \`pmset -a disablesleep 0|1\` without a password"
    echo "  display           pmset -a displaysleep $(display_minutes)   (now: mains $(pm 'AC Power' displaysleep), battery $(pm 'Battery Power' displaysleep))"
    echo "  on battery        pmset -b lowpowermode 1 powernap 0 tcpkeepalive 0"
    echo "  macOS updates     AutomaticallyInstallMacOSUpdates = false"
    echo "  lock-screen line  $([ "$(lock_message)" = 1 ] && echo "written" || echo "none (one that is there is removed)")"
    echo "  before-state      $([ -f "$BEFORE" ] && echo "already saved" || { [ -f "$RULE" ] && echo "not saved: server mode was applied before this existed" || echo "saved to $BEFORE"; })"
    echo "  presence loop     $(presence_armed && echo "already armed" || echo "armed ($PRESENCE_LABEL)")"
}

updates_word() {  # a function, not an inline case: bash 3.2 (macOS) cannot parse `case` inside $( )
    if [ "$1" = 1 ]; then echo "on again"; elif [ "$1" = 0 ]; then echo "stay off"; else echo "the key is removed (the macOS default)"; fi
}

dry_rollback() {
    echo "rollback (dry run: nothing is changed and no password is asked)"
    echo "  sudoers rule      remove $RULE; pmset -a disablesleep 0"
    if [ -f "$BEFORE" ]; then
        echo "  display           mains $(before_value displaysleep_ac) · battery $(before_value displaysleep_batt)   (this machine's own values)"
        echo "  on battery        lowpowermode $(before_value lowpowermode_batt) · powernap $(before_value powernap_batt) · tcpkeepalive $(before_value tcpkeepalive_batt)"
        echo "  macOS updates     $(updates_word "$(before_value autoinstall)")"
        echo "  lock-screen line  $([ -f "$BEFORE_TEXT" ] && echo "the line that was there before is written back" || echo "removed")"
    else
        echo "  no saved state on this machine: display 180 on both sources, battery lowpowermode 0 powernap 1 tcpkeepalive 1, macOS updates on (the values of 2026-11-14)"
    fi
    echo "  presence loop     $([ -f "$ARMED_BY_US" ] && echo "disarmed (apply armed it)" || echo "left as it is (apply did not arm it)")"
}

arm_presence() {  # user context, after the admin step: without the loop nothing keeps the Mac awake
    presence_armed && return 0
    if [ ! -f "$DEVICES" ] && [ -f "$(dirname "$SELF")/devices.sh" ]; then
        /bin/mkdir -p "$(dirname "$DEVICES")" && /bin/cp "$(dirname "$SELF")/devices.sh" "$DEVICES" && /bin/chmod +x "$DEVICES"
    fi
    [ -f "$DEVICES" ] || { echo "presence loop not armed: devices.sh is missing (run kun's setup.sh). The display rule is set, but nothing keeps this Mac awake."; return 0; }
    if bash "$DEVICES" --install-presence >/dev/null 2>&1 && presence_armed; then
        /bin/mkdir -p "$(dirname "$ARMED_BY_US")" && : > "$ARMED_BY_US"
        echo "presence loop armed"
    else
        echo "presence loop not armed: devices.sh --install-presence failed. The display rule is set, but nothing keeps this Mac awake."
    fi
}

disarm_presence() {  # only the loop apply armed; one that was there before server mode stays
    [ -f "$ARMED_BY_US" ] || return 0
    [ -f "$DEVICES" ] && bash "$DEVICES" --uninstall-presence >/dev/null 2>&1
    /bin/rm -f "$ARMED_BY_US"
    echo "presence loop disarmed"
}

save_before() {  # root, once: what this machine had, so rollback is its own and not another Mac's
    [ -f "$BEFORE" ] && return 0
    [ -f "$RULE" ] && return 0   # server mode was applied before this existed: the values now are not the before-state
    /bin/mkdir -p "$BEFORE_DIR" || return 0
    {
        echo "displaysleep_ac=$(pm 'AC Power' displaysleep)"
        echo "displaysleep_batt=$(pm 'Battery Power' displaysleep)"
        echo "lowpowermode_batt=$(pm 'Battery Power' lowpowermode)"
        echo "powernap_batt=$(pm 'Battery Power' powernap)"
        echo "tcpkeepalive_batt=$(pm 'Battery Power' tcpkeepalive)"
        echo "autoinstall=$(auto_install)"
    } > "$BEFORE"
    /usr/sbin/chown root:wheel "$BEFORE"; /bin/chmod 0644 "$BEFORE"
    local text
    if text="$(/usr/bin/defaults read "$LW" LoginwindowText 2>/dev/null)" && [ -n "$text" ] && [ "$text" != "$MESSAGE" ]; then
        printf '%s' "$text" > "$BEFORE_TEXT"; /usr/sbin/chown root:wheel "$BEFORE_TEXT"; /bin/chmod 0644 "$BEFORE_TEXT"
    fi
}

MODE="${1:-status}"
[ $# -gt 0 ] && shift
case "$MODE" in apply | rollback | status)
    while [ $# -gt 0 ]; do
        case "$MODE:$1" in
            apply:--minutes) whole_minutes "${2:-}" || { echo "keepawake-admin: --minutes takes a whole number from 1 to 180"; exit 1; }; OPT_MINUTES="$2"; shift ;;
            apply:--message) OPT_MESSAGE=1 ;;
            apply:--dry-run | rollback:--dry-run) OPT_DRY=1 ;;
            status:--json) OPT_JSON=1 ;;
            *) echo "$USAGE"; exit 1 ;;
        esac
        shift
    done ;;
esac

case "$MODE" in
    status) if [ "$OPT_JSON" = 1 ]; then status_json; else status; fi ;;
    apply | rollback)
        if [ "$OPT_DRY" = 1 ]; then "dry_$MODE"; exit 0; fi
        out="$(as_admin "$MODE")" || { echo "keepawake-admin: not applied — the dialog was cancelled or timed out."; echo "$out" | tail -2; exit 1; }
        echo "$out"
        if [ "$MODE" = apply ]; then arm_presence; else disarm_presence; fi
        status
        ;;
    apply-root)
        [ "$(id -u)" = 0 ] || { echo "apply-root must run as root"; exit 1; }
        user="${1:?user}"; minutes="${2:-10}"; message="${3:-0}"
        whole_minutes "$minutes" || minutes=10
        tmp="$(/usr/bin/mktemp /tmp/kun-pmset.XXXXXX)"
        printf '%s ALL=(root) NOPASSWD: /usr/bin/pmset -a disablesleep 0, /usr/bin/pmset -a disablesleep 1\n' "$user" > "$tmp"
        if ! /usr/sbin/visudo -cf "$tmp" >/dev/null 2>&1; then
            /bin/rm -f "$tmp"; echo "the sudoers rule did not pass visudo — nothing was changed"; exit 1
        fi
        save_before
        /usr/bin/install -m 0440 -o root -g wheel "$tmp" "$RULE"; /bin/rm -f "$tmp"
        /usr/bin/pmset -a displaysleep "$minutes" >/dev/null 2>&1
        /usr/bin/pmset -b lowpowermode 1 powernap 0 tcpkeepalive 0 >/dev/null 2>&1
        /usr/bin/defaults write "$SU" AutomaticallyInstallMacOSUpdates -bool false
        if [ "$message" = 1 ]; then
            /usr/bin/defaults write "$LW" LoginwindowText "$MESSAGE"
        else
            /usr/bin/defaults delete "$LW" LoginwindowText >/dev/null 2>&1
        fi
        echo "server mode applied (display dark after $minutes min, lock-screen line $([ "$message" = 1 ] && echo on || echo off))"
        ;;
    rollback-root)
        [ "$(id -u)" = 0 ] || { echo "rollback-root must run as root"; exit 1; }
        /bin/rm -f "$RULE"
        /usr/bin/pmset -a disablesleep 0 >/dev/null 2>&1
        if [ -f "$BEFORE" ]; then
            # Every value is checked as digits before it reaches pmset: the file is root-owned, and still not trusted blind.
            v="$(before_value displaysleep_ac)"; digits "$v" && /usr/bin/pmset -c displaysleep "$v" >/dev/null 2>&1
            v="$(before_value displaysleep_batt)"; digits "$v" && /usr/bin/pmset -b displaysleep "$v" >/dev/null 2>&1
            for key in lowpowermode powernap tcpkeepalive; do
                v="$(before_value "${key}_batt")"; digits "$v" && /usr/bin/pmset -b "$key" "$v" >/dev/null 2>&1
            done
            case "$(before_value autoinstall)" in
                1) /usr/bin/defaults write "$SU" AutomaticallyInstallMacOSUpdates -bool true ;;
                0) /usr/bin/defaults write "$SU" AutomaticallyInstallMacOSUpdates -bool false ;;
                *) /usr/bin/defaults delete "$SU" AutomaticallyInstallMacOSUpdates >/dev/null 2>&1 ;;
            esac
            if [ -f "$BEFORE_TEXT" ]; then
                /usr/bin/defaults write "$LW" LoginwindowText "$(/bin/cat "$BEFORE_TEXT")"
            else
                /usr/bin/defaults delete "$LW" LoginwindowText >/dev/null 2>&1
            fi
            /bin/rm -f "$BEFORE" "$BEFORE_TEXT"
            echo "server mode rolled back to what this machine had before"
        else
            /usr/bin/pmset -a displaysleep 180 >/dev/null 2>&1
            /usr/bin/pmset -b lowpowermode 0 powernap 1 tcpkeepalive 1 >/dev/null 2>&1
            /usr/bin/defaults write "$SU" AutomaticallyInstallMacOSUpdates -bool true
            /usr/bin/defaults delete "$LW" LoginwindowText >/dev/null 2>&1
            echo "server mode rolled back (no saved state on this machine: the values of 2026-11-14 were used)"
        fi
        ;;
    *) echo "$USAGE"; exit 1 ;;
esac
