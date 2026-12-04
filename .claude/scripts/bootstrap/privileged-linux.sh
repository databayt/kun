#!/bin/bash
# =============================================================================
# privileged-linux.sh — the only root step of the app-first install (kun#254)
# =============================================================================
# Runs ONCE as root through the polkit dialog the Kun app opens:
#   pkexec /bin/bash <dir>/bootstrap/privileged-linux.sh <user>
# Installs what needs the package manager: git, curl, ca-certificates, build tools, jq and
# the GitHub CLI. Everything else (nvm/node, pnpm, Claude Code) is per-user and runs later
# in from-app-linux.sh with no sudo. Non-interactive, idempotent, never reads stdin,
# self-contained (nothing user-editable is sourced into a root process).
#
# Prints the contract lines (bootstrap/CONTRACT.md §4): PROGRESS, STEP_OK, STEP_FAIL, DONE|FAILED.
# Flag: --dry-run prints the plan and changes nothing.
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

[[ "$(uname -s)" == "Linux" ]] || fail_all "privileged-linux.sh is for Linux"
if [[ -z "$TARGET" || ! "$TARGET" =~ ^[A-Za-z0-9._-]+$ ]] || ! id -u "$TARGET" >/dev/null 2>&1; then
    fail_all "usage: privileged-linux.sh <user> — a real local user name is required"
fi
if [[ "$DRY_RUN" != "1" && "$(id -u)" != "0" ]]; then
    fail_all "must run as root (the app runs it through pkexec)"
fi

export DEBIAN_FRONTEND=noninteractive
ERRORS=0

PKG=""
for pm in apt-get dnf pacman zypper; do
    command -v "$pm" >/dev/null 2>&1 && { PKG="$pm"; break; }
done
[[ -n "$PKG" ]] || fail_all "no supported package manager (apt, dnf, pacman, zypper)"

run() {
    if [[ "$DRY_RUN" == "1" ]]; then echo "# would run: $*"; return 0; fi
    # Heartbeat: PROGRESS every 30 s while a package install runs (CONTRACT.md §4).
    ( while sleep 30; do echo "PROGRESS:privileged:${PHASE:-working}"; done ) & local tick=$!
    "$@" >/dev/null 2>&1
    local rc=$?
    kill "$tick" 2>/dev/null; wait "$tick" 2>/dev/null
    return $rc
}

# step <id> <command...> — run one install, emit the contract line.
step() {
    local id="$1"; shift
    if run "$@"; then echo "STEP_OK:$id"; else echo "STEP_FAIL:$id:$* failed"; ERRORS=$((ERRORS + 1)); fi
}

PHASE="Refreshing the package index"; echo "PROGRESS:privileged:$PHASE"
case "$PKG" in
    apt-get) run apt-get update -y || true ;;
    pacman)  run pacman -Sy --noconfirm || true ;;
    zypper)  run zypper --non-interactive refresh || true ;;
esac

PHASE="Build tools, git, curl"; echo "PROGRESS:privileged:$PHASE"
case "$PKG" in
    apt-get)
        step git apt-get install -y git ca-certificates
        step curl apt-get install -y curl
        step build.tools apt-get install -y build-essential
        step jq apt-get install -y jq ;;
    dnf)
        step git dnf install -y git ca-certificates
        step curl dnf install -y curl
        step build.tools dnf install -y '@development-tools'
        step jq dnf install -y jq ;;
    pacman)
        step git pacman -S --noconfirm --needed git ca-certificates
        step curl pacman -S --noconfirm --needed curl
        step build.tools pacman -S --noconfirm --needed base-devel
        step jq pacman -S --noconfirm --needed jq ;;
    zypper)
        step git zypper --non-interactive install git ca-certificates
        step curl zypper --non-interactive install curl
        step build.tools zypper --non-interactive install -t pattern devel_basis
        step jq zypper --non-interactive install jq ;;
esac

PHASE="GitHub CLI"; echo "PROGRESS:privileged:$PHASE"
if command -v gh >/dev/null 2>&1; then
    echo "STEP_OK:gh"
else
    case "$PKG" in
        apt-get)
            # Official gh apt repository (the distro package lags).
            if [[ "$DRY_RUN" == "1" ]]; then
                echo "# would add the cli.github.com apt repo and install gh"; echo "STEP_OK:gh"
            elif curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
                && chmod go+r /usr/share/keyrings/githubcli-archive-keyring.gpg \
                && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
                && apt-get update -y >/dev/null 2>&1 \
                && apt-get install -y gh >/dev/null 2>&1; then
                echo "STEP_OK:gh"
            else
                echo "STEP_FAIL:gh:could not install the GitHub CLI from cli.github.com"; ERRORS=$((ERRORS + 1))
            fi ;;
        dnf)    step gh dnf install -y gh ;;
        pacman) step gh pacman -S --noconfirm --needed github-cli ;;
        zypper) step gh zypper --non-interactive install gh ;;
    esac
fi

if [[ "$ERRORS" -eq 0 ]]; then
    echo "DONE"
    exit 0
fi
echo "FAILED:$ERRORS privileged step(s) failed"
exit 1
