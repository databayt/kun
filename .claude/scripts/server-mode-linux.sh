#!/bin/bash
# server-mode-linux.sh — server mode for a Linux laptop (systemd): the lid can shut on mains power
# and the machine keeps working, the screen goes dark after a chosen number of idle minutes.
# The Linux twin of keepawake-admin.sh (macOS); the Kun app reads the same JSON from both.
#
#   bash server-mode-linux.sh apply [--minutes N] [--message] [--dry-run]
#   bash server-mode-linux.sh rollback [--dry-run]
#   bash server-mode-linux.sh status [--json]
#   --dry-run prints what would change and asks for nothing.
#   --message is accepted and ignored: a lock-screen line is not supported on Linux.
#
# What apply changes (commands read from the vendors' own documentation, 2026-11-30):
#   /etc/systemd/logind.conf.d/99-kun-server-mode.conf
#       [Login] HandleLidSwitchExternalPower=ignore  (lid shut on external power does nothing)
#               IdleAction=ignore                    (logind never suspends an idle machine)
#       https://www.freedesktop.org/software/systemd/man/latest/logind.conf.html (read 2026-11-30:
#       drop-ins live in /etc/systemd/logind.conf.d/*.conf and are read in file-name order, so a
#       99- file wins; HandleLidSwitchExternalPower= needs an explicit value to take effect;
#       IdleAction= accepts "ignore")
#   systemctl kill -s HUP systemd-logind.service     (logind re-reads its configuration)
#       https://www.freedesktop.org/software/systemd/man/latest/systemd-logind.service.html
#       (read 2026-11-30: SIGHUP "reloads the service configuration file")
#   gsettings set org.gnome.desktop.session idle-delay <minutes*60>
#   gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type 'nothing'
#       the GNOME desktop's own idle settings (the screen goes dark; the desktop does not suspend
#       the machine on mains). Schemas, read 2026-11-30:
#       https://gitlab.gnome.org/GNOME/gsettings-desktop-schemas/-/blob/master/schemas/org.gnome.desktop.session.gschema.xml.in
#       https://gitlab.gnome.org/GNOME/gnome-settings-daemon/-/blob/master/data/org.gnome.settings-daemon.plugins.power.gschema.xml.in
#       gsettings itself: https://man.archlinux.org/man/gsettings.1
#       These run as the person, in their own session, so they need no elevation. With no GNOME
#       session on the bus (ssh, KDE, a server) the script says so plainly and sets nothing.
#
# Why systemd-inhibit is not used: an inhibitor lock lives only as long as the process that holds
# it (https://www.freedesktop.org/software/systemd/man/latest/systemd-inhibit.html, read
# 2026-11-30). The drop-in survives a reboot and needs no process, so it is the presence.
#
# Elevation: only the logind step needs root. It is re-run through pkexec, the desktop's own
# authentication prompt (https://www.freedesktop.org/software/polkit/docs/latest/pkexec.1.html,
# read 2026-11-30: pkexec runs a program as root after administrator authentication; exit 126 =
# the dialog was dismissed, 127 = not authorized or failed). The password never touches this script.
#
# Before-state: /var/lib/kun/server-before, written once by the first apply, as root: whether the
# drop-in existed (and its text, base64), plus the person's idle-delay and sleep-inactive-ac-type.
# Rollback puts exactly that back and removes the file. Nothing else is ever written.
#
# Keyboard backlight is the maker's own setting on these laptops and is not touched here.
set -u

SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
DROPIN_DIR=/etc/systemd/logind.conf.d
DROPIN="$DROPIN_DIR/99-kun-server-mode.conf"
BEFORE_DIR=/var/lib/kun
BEFORE="$BEFORE_DIR/server-before"
MARKER="# Written by Kun server mode. Rollback removes or restores this file."
MACHINE_SETTINGS="$HOME/.kun/machine/settings.json"
GS_SESSION=org.gnome.desktop.session
GS_POWER=org.gnome.settings-daemon.plugins.power
AC_TYPES="nothing blank suspend shutdown hibernate interactive logout"

OPT_MINUTES=""
OPT_DRY=""
OPT_JSON=""
OPT_MESSAGE=""
USAGE="usage: server-mode-linux.sh apply [--minutes N] [--message] [--dry-run] | rollback [--dry-run] | status [--json]"

whole_minutes() {  # 1..180, digits only; anything else is no answer
    case "$1" in '' | *[!0-9]*) return 1 ;; esac
    [ "${#1}" -le 3 ] && [ "$1" -ge 1 ] && [ "$1" -le 180 ]
}

digits() { case "$1" in '' | *[!0-9]*) return 1 ;; esac; [ "${#1}" -le 7 ]; }

known_ac_type() {
    local t
    for t in $AC_TYPES; do [ "$t" = "$1" ] && return 0; done
    return 1
}

machine_minutes() {  # --minutes, then server.minutes in this machine's settings, then 10
    local v="$OPT_MINUTES"
    if ! whole_minutes "$v" && [ -f "$MACHINE_SETTINGS" ]; then
        if command -v jq >/dev/null 2>&1; then
            v="$(jq -r '.server.minutes // empty' "$MACHINE_SETTINGS" 2>/dev/null)"
        elif command -v python3 >/dev/null 2>&1; then
            v="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("server",{}).get("minutes",""))' "$MACHINE_SETTINGS" 2>/dev/null)"
        fi
    fi
    whole_minutes "$v" || v=10
    echo "$v"
}

# ---- pure parts (exercised by the tests, no root and no systemd) ----

dropin_text() {
    echo "$MARKER"
    echo "[Login]"
    echo "HandleLidSwitchExternalPower=ignore"
    echo "IdleAction=ignore"
}

# gsettings prints a uint32 as "uint32 300" (or "300"), a string as 'suspend'
gs_uint() { local v="${1#uint32 }"; digits "$v" && echo "$v"; }
gs_word() { local v="${1#\'}"; v="${v%\'}"; known_ac_type "$v" && echo "$v"; }

# build_before <existed 0|1> <dropin file or -> <idle seconds|none> <ac type|none>
build_before() {
    local b64=""
    if [ "$1" = 1 ] && [ -f "$2" ]; then b64="$(base64 < "$2" | tr -d '\n')"; fi
    echo "dropin_existed=$1"
    echo "dropin_b64=$b64"
    echo "idle_delay=$3"
    echo "ac_type=$4"
}

# before_get <file> <key> — one value, checked against what that key may hold; empty = unusable
before_get() {
    local v
    v="$(sed -n "s/^$2=//p" "$1" 2>/dev/null | head -n 1)"
    case "$2" in
        dropin_existed) case "$v" in 0 | 1) echo "$v" ;; esac ;;
        dropin_b64) case "$v" in *[!A-Za-z0-9+/=]*) ;; *) [ "${#v}" -le 8192 ] && echo "$v" ;; esac ;;
        idle_delay) if [ "$v" = none ] || digits "$v"; then echo "$v"; fi ;;
        ac_type) if [ "$v" = none ] || known_ac_type "$v"; then echo "$v"; fi ;;
    esac
}

# the saved drop-in text is only written to a .conf file, but still refuse anything that is not text
decode_dropin() {
    local text
    text="$(printf '%s' "$1" | { base64 -d 2>/dev/null || base64 -D 2>/dev/null; })" || return 1
    [ "${#text}" -le 4096 ] || return 1
    if printf '%s' "$text" | LC_ALL=C grep -q '[^[:print:][:space:]]'; then return 1; fi
    printf '%s\n' "$text"
}

# ---- the machine ----

gs_get() { gsettings get "$1" "$2" 2>/dev/null; }
have_session() {  # a GNOME session this shell can talk to
    command -v gsettings >/dev/null 2>&1 && [ -n "${DBUS_SESSION_BUS_ADDRESS:-}" ] && gs_get $GS_SESSION idle-delay >/dev/null
}
cur_idle() { have_session && gs_uint "$(gs_get $GS_SESSION idle-delay)"; }
cur_ac() { have_session && gs_word "$(gs_get $GS_POWER sleep-inactive-ac-type)"; }

in_place() { [ -f "$DROPIN" ] && grep -qx 'HandleLidSwitchExternalPower=ignore' "$DROPIN" 2>/dev/null; }
saved() { [ -f "$BEFORE" ]; }

pct=""
power_source() {  # prints "AC Power" or "Battery Power"; the percent lands in $pct (call without $( ) to keep it)
    local d t on="" bat=""
    pct=""
    for d in /sys/class/power_supply/*; do
        [ -d "$d" ] || continue
        t="$(cat "$d/type" 2>/dev/null)"
        case "$t" in
            Mains) [ "$(cat "$d/online" 2>/dev/null)" = 1 ] && on=1 ;;
            Battery) bat=1; [ -z "$pct" ] && pct="$(cat "$d/capacity" 2>/dev/null)" ;;
        esac
    done
    digits "$pct" || pct=""
    if [ -n "$on" ] || [ -z "$bat" ]; then POWER="AC Power"; else POWER="Battery Power"; fi
}

status() {
    local idle ac
    idle="$(cur_idle)"; ac="$(cur_ac)"
    echo "lid shut          $(in_place && echo "on mains power it does nothing ($DROPIN)" || echo "not set: the system default applies")"
    echo "idle suspend      logind: $(in_place && echo "never (IdleAction=ignore)" || echo "system default") · desktop on mains: ${ac:-unknown (no desktop session this shell can reach)}"
    if [ -n "$idle" ]; then
        echo "screen dark       after $((idle / 60)) min idle"
    else
        echo "screen dark       cannot be read or set from here (no GNOME session on this shell: ssh, another desktop, or no desktop). Set it in the desktop's own Power settings."
    fi
    echo "lock message      not supported on Linux (--message is ignored)"
    echo "keyboard light    the maker's own setting: the keyboard's backlight key, or the desktop's Settings"
    echo "presence          $(in_place && echo "armed (the drop-in keeps the machine awake with the lid shut on mains)" || echo "not armed: nothing keeps the machine awake with the lid shut")"
    echo "saved before      $(saved && echo "yes — rollback restores this machine's own values" || echo "no — rollback removes the drop-in and resets the two desktop settings")"
    power_source
    echo "power now         $POWER${pct:+ · $pct%}"
}

num_or_null() { digits "$1" && echo "$1" || echo null; }
yes_no() { "$@" && echo true || echo false; }

status_json() {  # one object, no jq needed; the Kun app's Settings reads it
    local idle mins=null
    idle="$(cur_idle)"
    [ -n "$idle" ] && mins=$((idle / 60))
    power_source
    printf '{"os":"linux","supported":true,"applied":%s,"display_minutes":{"mains":%s,"battery":%s},"lock_message":false,"presence":%s,"saved_before":%s,"power":"%s","percent":%s,"wants":{"minutes":%s,"message":false}}\n' \
        "$(yes_no in_place)" "$mins" "$mins" "$(yes_no in_place)" "$(yes_no saved)" \
        "$POWER" "$(num_or_null "$pct")" "$(machine_minutes)"
}

dry_apply() {
    echo "apply (dry run: nothing is changed and no password is asked)"
    echo "  lid shut          $DROPIN: HandleLidSwitchExternalPower=ignore, IdleAction=ignore  (written through pkexec, the desktop's own prompt)"
    echo "  logind            systemctl kill -s HUP systemd-logind.service"
    if have_session; then
        echo "  screen dark       gsettings $GS_SESSION idle-delay $(( $(machine_minutes) * 60 ))   (now: ${1:-unknown} s)"
        echo "  desktop suspend   gsettings $GS_POWER sleep-inactive-ac-type 'nothing'   (now: ${2:-unknown})"
    else
        echo "  screen dark       not set: no GNOME session this shell can reach. Set the blank time ($(machine_minutes) min) in the desktop's Power settings."
    fi
    echo "  lock-screen line  not supported on Linux"
    echo "  keyboard light    left alone: the maker's own setting"
    echo "  before-state      $(saved && echo "already saved" || { in_place && echo "not saved: server mode was applied before this existed" || echo "saved to $BEFORE"; })"
}

dry_rollback() {
    echo "rollback (dry run: nothing is changed and no password is asked)"
    if saved; then
        echo "  lid shut          $([ "$(before_get "$BEFORE" dropin_existed)" = 1 ] && echo "the drop-in that was there before is written back" || echo "remove $DROPIN")"
        echo "  desktop           idle-delay $(before_get "$BEFORE" idle_delay) · sleep-inactive-ac-type $(before_get "$BEFORE" ac_type)   (this machine's own values)"
    elif in_place; then
        echo "  no saved state on this machine: remove $DROPIN and reset the two desktop settings to the desktop's defaults"
    else
        echo "  nothing to roll back: server mode is not set here"
    fi
}

reload_logind() { systemctl kill -s HUP systemd-logind.service >/dev/null 2>&1; }

as_root() {  # as_root <mode-root> [args…] — the same file as root, behind the desktop's own prompt
    local rc=0
    if [ "$(id -u)" = 0 ]; then bash "$SELF" "$@"; return $?; fi
    command -v pkexec >/dev/null 2>&1 || { echo "server-mode: pkexec is not installed, so there is no safe way to ask for the password here"; return 127; }
    # The path goes to a root process: only plain path characters.
    case "$SELF" in *[!A-Za-z0-9_./-]*) echo "server-mode: refused — the script's path holds a character other than letters, digits and _ . / -"; return 1 ;; esac
    pkexec /bin/bash "$SELF" "$@" || rc=$?
    return $rc
}

write_dropin() {
    local tmp
    mkdir -p "$DROPIN_DIR" || return 1
    tmp="$(mktemp "$DROPIN_DIR/.kun.XXXXXX")" || return 1
    dropin_text > "$tmp" && chmod 0644 "$tmp" && mv -f "$tmp" "$DROPIN" || { rm -f "$tmp"; return 1; }
}

fail_word() {  # fail_word <what> <rc> <output>
    if [ "$2" = 126 ]; then
        echo "server-mode: $1 — the password prompt was cancelled."
    else
        echo "server-mode: $1 — the prompt failed or the sign-in was refused."; echo "$3" | tail -2
    fi
}

MODE="${1:-status}"
[ $# -gt 0 ] && shift

if [ "$MODE" = __test ]; then  # the pure parts, no OS check: SERVER_MODE_TEST=1 bash server-mode-linux.sh __test <name> …
    [ "${SERVER_MODE_TEST:-}" = 1 ] || exit 1
    t="${1:-}"; [ $# -gt 0 ] && shift
    case "$t" in
        whole_minutes | digits | dropin_text | gs_uint | gs_word | build_before | before_get | decode_dropin) "$t" "$@"; exit $? ;;
        *) echo "unknown test $t"; exit 2 ;;
    esac
fi

# the wrong OS answers plainly and exits 0
if [ "$(uname -s)" != Linux ] || ! command -v systemctl >/dev/null 2>&1; then
    os="$(uname -s | tr '[:upper:]' '[:lower:]')"
    case "$MODE:${1:-}" in
        status:--json) printf '{"os":"%s","supported":false}\n' "$os" ;;
        *) echo "server-mode-linux: for Linux with systemd only (this is $os). Nothing was changed." ;;
    esac
    exit 0
fi

case "$MODE" in apply | rollback | status)
    while [ $# -gt 0 ]; do
        case "$MODE:$1" in
            apply:--minutes) whole_minutes "${2:-}" || { echo "server-mode: --minutes takes a whole number from 1 to 180"; exit 1; }; OPT_MINUTES="$2"; shift ;;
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
    apply)
        idle="$(cur_idle)"; ac="$(cur_ac)"
        if [ "$OPT_DRY" = 1 ]; then dry_apply "$idle" "$ac"; exit 0; fi
        [ "$OPT_MESSAGE" = 1 ] && echo "lock-screen line: not supported on Linux, skipped"
        rc=0; out="$(as_root apply-root "${idle:-none}" "${ac:-none}" 2>&1)" || rc=$?
        if [ $rc -ne 0 ]; then fail_word "not applied" "$rc" "$out"; exit 1; fi
        echo "$out"
        mins="$(machine_minutes)"
        if have_session; then
            if gsettings set $GS_SESSION idle-delay "$((mins * 60))" 2>/dev/null; then
                echo "screen dark after $mins min idle"
            else
                echo "screen dark: gsettings refused the change; set $mins min in the desktop's Power settings."
            fi
            gsettings set $GS_POWER sleep-inactive-ac-type nothing 2>/dev/null || echo "desktop suspend on mains: could not be set; check the desktop's Power settings."
        else
            echo "screen dark: not set — no GNOME session this shell can reach (ssh, another desktop, or none). Set $mins min in the desktop's Power settings."
        fi
        status
        ;;
    rollback)
        if [ "$OPT_DRY" = 1 ]; then dry_rollback; exit 0; fi
        if ! saved && ! in_place; then echo "nothing to roll back: server mode is not set here"; exit 0; fi
        # read the person's values while the file is still there; restore them after root has done its part
        idle=""; ac=""
        if saved; then idle="$(before_get "$BEFORE" idle_delay)"; ac="$(before_get "$BEFORE" ac_type)"; fi
        rc=0; out="$(as_root rollback-root 2>&1)" || rc=$?
        if [ $rc -ne 0 ]; then fail_word "not rolled back" "$rc" "$out"; exit 1; fi
        echo "$out"
        if have_session; then
            # a saved value goes back as it was; "none" (the key could not be read then) and no saved state reset to the desktop default
            if [ -n "$idle" ] && [ "$idle" != none ]; then gsettings set $GS_SESSION idle-delay "$idle" 2>/dev/null; else gsettings reset $GS_SESSION idle-delay 2>/dev/null; fi
            if [ -n "$ac" ] && [ "$ac" != none ]; then gsettings set $GS_POWER sleep-inactive-ac-type "$ac" 2>/dev/null; else gsettings reset $GS_POWER sleep-inactive-ac-type 2>/dev/null; fi
            echo "desktop settings put back"
        else
            echo "desktop settings: no GNOME session this shell can reach; screen-dark and suspend settings were left as they are."
        fi
        status
        ;;
    apply-root)
        [ "$(id -u)" = 0 ] || { echo "apply-root must run as root"; exit 1; }
        idle="${1:-none}"; ac="${2:-none}"
        if [ "$idle" != none ] && ! digits "$idle"; then idle=none; fi
        if [ "$ac" != none ] && ! known_ac_type "$ac"; then ac=none; fi
        # First apply only: save what this machine had. A drop-in that is already ours means an older apply: nothing true to save.
        if ! saved && ! in_place; then
            mkdir -p "$BEFORE_DIR" || exit 1
            existed=0; [ -f "$DROPIN" ] && existed=1
            tmp="$(mktemp "$BEFORE_DIR/.before.XXXXXX")" || exit 1
            build_before "$existed" "$DROPIN" "$idle" "$ac" > "$tmp" && chmod 0644 "$tmp" && mv -f "$tmp" "$BEFORE" || { rm -f "$tmp"; echo "could not save the before-state — nothing was changed"; exit 1; }
        fi
        write_dropin || { echo "could not write $DROPIN"; exit 1; }
        reload_logind || echo "logind did not take the reload signal; the setting is read at the next boot"
        echo "server mode applied: lid shut on mains power does nothing, no idle suspend (logind)"
        ;;
    rollback-root)
        [ "$(id -u)" = 0 ] || { echo "rollback-root must run as root"; exit 1; }
        if saved; then
            if [ "$(before_get "$BEFORE" dropin_existed)" = 1 ] && text="$(decode_dropin "$(before_get "$BEFORE" dropin_b64)")" && [ -n "$text" ]; then
                mkdir -p "$DROPIN_DIR"
                tmp="$(mktemp "$DROPIN_DIR/.kun.XXXXXX")" && printf '%s\n' "$text" > "$tmp" && chmod 0644 "$tmp" && mv -f "$tmp" "$DROPIN" || { echo "could not write the saved drop-in back"; exit 1; }
            else
                rm -f "$DROPIN"
            fi
            rm -f "$BEFORE"
            echo "server mode rolled back to what this machine had before"
        else
            # no saved state: only remove a drop-in that is ours
            if [ -f "$DROPIN" ] && grep -qxF "$MARKER" "$DROPIN"; then rm -f "$DROPIN"; fi
            echo "server mode rolled back (no saved state on this machine: the drop-in was removed)"
        fi
        reload_logind || echo "logind did not take the reload signal; the setting is read at the next boot"
        ;;
    *) echo "$USAGE"; exit 1 ;;
esac
