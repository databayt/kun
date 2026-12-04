#!/bin/bash
# =============================================================================
# privileged-mac.sh — the only root step of the app-first install (kun#254)
# =============================================================================
# Runs ONCE as root, through the system password dialog the Kun app opens:
#   osascript -e 'do shell script "/bin/bash <dir>/bootstrap/privileged-mac.sh <user>" with administrator privileges'
# Does only what needs root, nothing per-user:
#   1. Xcode Command Line Tools, headless (same trick as lib/zero-touch.sh zt_clt_ensure,
#      minus sudo and minus the GUI dialog fallback: root has no window to click in)
#   2. the Homebrew prefix, created and owned by <user>, so Homebrew installs later with
#      NO sudo (mirrors what Homebrew's own install.sh does as root: directory list,
#      mkdir, chmod, chown, chgrp admin) + /etc/paths.d/homebrew on Apple Silicon
# Idempotent. Never reads stdin. Self-contained on purpose: nothing a user can edit is
# sourced into a root process.
#
# Prints the contract lines (bootstrap/CONTRACT.md §4): PROGRESS, STEP_OK, STEP_FAIL, DONE|FAILED.
# Flag: --dry-run prints what it would do and changes nothing (no root needed).
# =============================================================================

set -u
exec </dev/null

DRY_RUN=0
TARGET=""
for a in "$@"; do
    case "$a" in
        --dry-run) DRY_RUN=1 ;;
        *) [[ -z "$TARGET" ]] && TARGET="$a" ;;
    esac
done

fail_all() { echo "FAILED:$1"; exit 1; }

[[ "$(uname)" == "Darwin" ]] || fail_all "privileged-mac.sh is for macOS"
if [[ -z "$TARGET" || ! "$TARGET" =~ ^[A-Za-z0-9._-]+$ ]] || ! TARGET_UID=$(id -u "$TARGET" 2>/dev/null); then
    fail_all "usage: privileged-mac.sh <user> — a real local user name is required"
fi
[[ "$TARGET_UID" != "0" ]] || fail_all "the target user must not be root"
if [[ "$DRY_RUN" != "1" && "$(id -u)" != "0" ]]; then
    fail_all "must run as root (the app runs it through the administrator dialog)"
fi

ERRORS=0

# Intel Macs: Homebrew's current install.sh aborts ("only supported on Apple Silicon"), so without a
# Homebrew already in /usr/local there is nothing the app can install. Say so before the password dialog.
if [[ "$(sysctl -n hw.optional.arm64 2>/dev/null)" != "1" && ! -x /usr/local/bin/brew ]]; then
    fail_all "Intel Macs need Homebrew installed by hand first (docs.brew.sh/Installation) - Homebrew's installer no longer supports Intel, so the Kun app cannot set this Mac up"
fi

# ── 1. Command Line Tools ───────────────────────────────────────
echo "PROGRESS:privileged:Developer tools (Command Line Tools)"
# Heartbeat: PROGRESS every 30 s while a long command runs (CONTRACT.md §4). tick_start/tick_stop.
TICK_PID=""
tick_start() { ( while sleep 30; do echo "PROGRESS:privileged:$1"; done ) & TICK_PID=$!; }
tick_stop() { [[ -n "$TICK_PID" ]] && { kill "$TICK_PID" 2>/dev/null; wait "$TICK_PID" 2>/dev/null; TICK_PID=""; }; return 0; }
trap tick_stop EXIT

clt_install() {
    xcode-select -p >/dev/null 2>&1 && return 0
    local flag="/tmp/.com.apple.dt.CommandLineTools.installondemand.in-progress" label="" i
    # The marker makes softwareupdate list the CLT package; we install it by label.
    # The list can lag behind a fresh boot: retry for up to 5 minutes.
    for (( i = 0; i < 60; i++ )); do
        touch "$flag"
        label=$(softwareupdate -l 2>/dev/null \
            | grep -B1 -E 'Command Line Tools' \
            | awk -F'*' '/^ *\*/ {print $2}' \
            | sed -e 's/^ *Label: //' -e 's/^ *//' \
            | sort -V | tail -n1)
        [[ -n "$label" ]] && break
        [[ $((i % 6)) -eq 5 ]] && echo "PROGRESS:privileged:Developer tools (waiting for the update list)"
        sleep 5
    done
    if [[ -n "$label" ]]; then
        tick_start "Developer tools (downloading and installing)"
        softwareupdate -i "$label" --verbose || true
        tick_stop
        /usr/bin/xcode-select --switch /Library/Developer/CommandLineTools 2>/dev/null || true
    fi
    rm -f "$flag"
    xcode-select -p >/dev/null 2>&1 && return 0
    # Fallback: Apple's own installer, polled for up to 20 minutes.
    echo "PROGRESS:privileged:Developer tools (Apple installer)"
    xcode-select --install >/dev/null 2>&1 || true
    tick_start "Developer tools (Apple installer)"
    for (( i = 0; i < 400; i++ )); do
        xcode-select -p >/dev/null 2>&1 && { tick_stop; return 0; }
        sleep 3
    done
    tick_stop
    xcode-select -p >/dev/null 2>&1
}
if [[ "$DRY_RUN" == "1" ]]; then
    if xcode-select -p >/dev/null 2>&1; then echo "STEP_OK:clt"; else echo "# would install the Command Line Tools by softwareupdate label"; echo "STEP_OK:clt"; fi
elif clt_install; then
    echo "STEP_OK:clt"
else
    echo "STEP_FAIL:clt:the Command Line Tools did not install (softwareupdate listed no package and Apple's installer did not finish in 20 min)"
    ERRORS=$((ERRORS + 1))
fi

# ── 2. Homebrew prefix owned by the user ────────────────────────
echo "PROGRESS:privileged:Homebrew folders"

# The group Homebrew would use: admin for admin members, else the user's own group.
GROUP_CHMOD="g+rwx"
if id -Gn "$TARGET" | tr ' ' '\n' | grep -qx admin; then
    GROUP="admin"
else
    GROUP=$(id -gn "$TARGET")
    [[ "$GROUP" == "staff" ]] && GROUP_CHMOD="go-w"
fi

if [[ "$(sysctl -n hw.optional.arm64 2>/dev/null)" == "1" ]]; then
    PREFIX="/opt/homebrew"; ARM=1
else
    PREFIX="/usr/local"; ARM=0   # Intel only reaches here with a Homebrew already installed (checked above); the legacy layout
fi

# Same list as Homebrew install.sh (directories used for mkdirs).
DIRS="bin etc include lib libexec sbin share var opt share/zsh share/zsh/site-functions var/homebrew var/homebrew/linked Cellar Caskroom Frameworks"

brew_dirs() {
    local d p
    if [[ ! -d "$PREFIX" ]]; then
        /usr/bin/install -d -o "$TARGET" -g "$GROUP" -m 0755 "$PREFIX" || return 1
    fi
    for d in $DIRS; do
        p="$PREFIX/$d"
        [[ -d "$p" ]] || /bin/mkdir -p "$p" || return 1
        /bin/chmod "u=rwx,$GROUP_CHMOD" "$p" || return 1
        # zsh refuses to read group-writable completion dirs.
        case "$d" in share/zsh|share/zsh/site-functions) /bin/chmod go-w "$p" ;; esac
        /usr/sbin/chown "$TARGET" "$p" || return 1
        /usr/bin/chgrp "$GROUP" "$p" || return 1
    done
    if [[ "$ARM" == "1" ]]; then
        # The prefix is the repository on Apple Silicon.
        /usr/sbin/chown "$TARGET:$GROUP" "$PREFIX" || return 1
        # PATH for every shell, as Homebrew's installer does when it has root.
        /bin/mkdir -p /etc/paths.d
        printf '%s\n' "$PREFIX/bin" > /etc/paths.d/homebrew.kun-tmp \
            && /usr/bin/install -o root -g wheel -m 0644 /etc/paths.d/homebrew.kun-tmp /etc/paths.d/homebrew
        rm -f /etc/paths.d/homebrew.kun-tmp
    else
        /bin/mkdir -p "$PREFIX/Homebrew" || return 1
        /usr/sbin/chown -R "$TARGET:$GROUP" "$PREFIX/Homebrew" || return 1
    fi
    return 0
}

if [[ "$DRY_RUN" == "1" ]]; then
    echo "# would create $PREFIX/{$(echo "$DIRS" | tr ' ' ',')} owned by $TARGET:$GROUP"
    [[ "$ARM" == "1" ]] && echo "# would write /etc/paths.d/homebrew"
    echo "STEP_OK:brew.dirs"
elif brew_dirs; then
    echo "STEP_OK:brew.dirs"
else
    echo "STEP_FAIL:brew.dirs:could not prepare $PREFIX for $TARGET"
    ERRORS=$((ERRORS + 1))
fi

if [[ "$ERRORS" -eq 0 ]]; then
    echo "DONE"
    exit 0
fi
echo "FAILED:$ERRORS privileged step(s) failed"
exit 1
