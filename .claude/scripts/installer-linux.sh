#!/bin/bash
# =============================================================================
# Quiet Wizard — Linux Installer
# =============================================================================
# App-first (kun#254): by default this downloads the Kun app, opens it and exits — the app
# runs the install itself (bootstrap/CONTRACT.md). Below that, the terminal flow (kun#247)
# is the fallback (KUN_NO_APP=1, no GUI, or the app fails): three touches, then the app
# opens and its agent heals the rest:
#   1. paste the one-liner  2. the computer password, once  3. approve the GitHub
#   device code in the browser (that page also offers sign-up). No dialogs, no questions.
# Claude sign-in is an optional item in the Kun app, not part of this installer.
#
# Bootstrap:
#   curl -fsSL https://kun.databayt.org/install | bash
# Direct:
#   bash <(curl -fsSL https://raw.githubusercontent.com/databayt/kun/main/.claude/scripts/installer-linux.sh)
# Dry run (no GitHub login, installs, or backend): --dry-run
#
# State file: ${XDG_CONFIG_HOME:-~/.config}/databayt/installer-state.json
#
# NOTE: Claude Desktop is NOT available on Linux. Linux users use the Kun app
# (AppImage) + CLI + browser.
# =============================================================================

set -e

DRY_RUN=0
for _a in "$@"; do [[ "$_a" == "--dry-run" ]] && DRY_RUN=1; done
[[ "${1:-}" == "--no-gui" || "${1:-}" == "--dry-run" ]] && shift

# ── State file ──────────────────────────────────────────────────
STATE_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/databayt"
STATE_FILE="$STATE_DIR/installer-state.json"
mkdir -p "$STATE_DIR"

state_get() {
    [[ -f "$STATE_FILE" ]] || { echo ""; return; }
    python3 -c "import json,sys; d=json.load(open('$STATE_FILE')); print(d.get('$1',''))" 2>/dev/null
}
state_set() {
    python3 -c "
import json, os
p = '$STATE_FILE'
d = json.load(open(p)) if os.path.exists(p) else {}
d['$1'] = '$2'
json.dump(d, open(p, 'w'), indent=2)
" 2>/dev/null || true   # python3 may not exist yet on a fresh image; state is best-effort
}

notify() { printf "\033[1;36m[%s]\033[0m %s\n" "$1" "$2"; }
# ── Shared helpers (lib/zero-touch.sh) ──────────────────────────
# Before the clone exists, the lib comes from a local checkout if there is one,
# otherwise straight from raw GitHub (the repo is public). Needs curl only.
ZT_LIB=""
for _c in "$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd)/lib/zero-touch.sh" "$HOME/kun/.claude/scripts/lib/zero-touch.sh"; do
    [[ -f "$_c" ]] && { ZT_LIB="$_c"; break; }
done
if [[ -z "$ZT_LIB" ]]; then
    ZT_LIB="$(mktemp "${TMPDIR:-/tmp}/zero-touch.XXXXXX")"
    if ! curl -fsSL "https://raw.githubusercontent.com/databayt/kun/main/.claude/scripts/lib/zero-touch.sh" -o "$ZT_LIB"; then
        echo "Setup failed: could not download the installer helpers. Check your network and re-run." >&2
        exit 1
    fi
fi
# shellcheck disable=SC1090
. "$ZT_LIB"
zt_init
trap 'zt_sudo_stop; zt_prompt_cleanup' EXIT

zt_prompt "paste"   # touch 1: the one-liner itself

# Kun desktop app (AppImage). Idempotent, opt out with KUN_NO_APP=1, a failure only warns.
KUN_DOWNLOAD_PAGE="https://kun.databayt.org/download"
KUN_APPIMAGE="$HOME/Applications/Kun.AppImage"
install_kun_app() {
    [[ "${KUN_NO_APP:-}" == "1" ]] && return 0
    if [[ -x "$KUN_APPIMAGE" ]]; then
        echo "Kun app already installed — skipping download (it updates itself)."
    else
        mkdir -p "$HOME/Applications" || return 1
        echo "Downloading the Kun app..."
        curl -fL --retry 2 -o "$KUN_APPIMAGE.part" "$KUN_DOWNLOAD_PAGE/linux-appimage" || { rm -f "$KUN_APPIMAGE.part"; return 1; }
        mv "$KUN_APPIMAGE.part" "$KUN_APPIMAGE" && chmod +x "$KUN_APPIMAGE" || return 1
    fi
    local apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
    if [[ ! -f "$apps/kun.desktop" ]]; then
        mkdir -p "$apps" || return 1
        cat > "$apps/kun.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Kun
Comment=Kun desktop app
Exec="$KUN_APPIMAGE" --appimage-extract-and-run %U
Terminal=false
Categories=Development;Utility;
DESKTOP
    fi
}
# open_kun_app — start the AppImage detached; 0 when it is still running after a moment.
open_kun_app() {
    [[ -x "$KUN_APPIMAGE" ]] || return 1
    nohup "$KUN_APPIMAGE" --appimage-extract-and-run >/dev/null 2>&1 </dev/null &
    local pid=$!
    disown 2>/dev/null || true
    sleep 2
    kill -0 "$pid" 2>/dev/null
}

# ── App-first (kun#254): the default. Download the AppImage, open it, get out of the way ──
# No sudo, no git, no clone: the Kun app runs bootstrap/privileged-linux.sh (one pkexec
# dialog) and bootstrap/from-app-linux.sh itself. The terminal flow below is the fallback:
# KUN_NO_APP=1, no $DISPLAY/$WAYLAND_DISPLAY, or the download / open fails.
if [[ "${KUN_NO_APP:-}" != "1" ]] && zt_has_gui && zt_app_installs; then
    if [[ "$DRY_RUN" == "1" ]]; then
        echo "Dry run — app-first would: download the Kun AppImage to ~/Applications, add the launcher, open it"
        zt_prompt_report
        exit 0
    fi
    echo "Opening the Kun app..."
    if install_kun_app && open_kun_app; then
        echo "Kun is open — it takes it from here"
        echo ""
        zt_prompt_report
        exit 0
    fi
    KUN_APP_FAILED=1
    echo "Could not open the Kun app — continuing in this terminal." >&2
fi


# ── Touch 2: the computer password, once ────────────────────────
zt_sudo_start || echo "  · No admin rights — continuing; some installs may fail." >&2

# ── Bootstrap: ensure git, then clone kun ───────────────────────
# git is needed to clone the repo that installs git. Non-interactive flags only.
if ! command -v git >/dev/null 2>&1; then
    notify "Installing" "git (prerequisite for clone)"
    SUDO=""; [[ "$(id -u)" != "0" ]] && SUDO="sudo"
    if   command -v apt-get >/dev/null 2>&1; then $SUDO env DEBIAN_FRONTEND=noninteractive apt-get update -y >/dev/null 2>&1 || true; $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y git ca-certificates >/dev/null 2>&1 || true
    elif command -v dnf     >/dev/null 2>&1; then $SUDO dnf install -y git >/dev/null 2>&1 || true
    elif command -v pacman  >/dev/null 2>&1; then $SUDO pacman -S --noconfirm --needed git >/dev/null 2>&1 || true
    elif command -v zypper  >/dev/null 2>&1; then $SUDO zypper --non-interactive install git >/dev/null 2>&1 || true
    fi
fi
if ! command -v git >/dev/null 2>&1; then
    echo "git is required but could not be installed automatically." >&2
    echo "Install git, then re-run:  curl -fsSL https://kun.databayt.org/install | bash" >&2
    exit 1
fi

# ── Clone kun if not present (public repo, plain https) ─────────
if [[ ! -d "$HOME/kun" ]]; then
    notify "Cloning" "kun repo"
    if ! clone_err=$(git clone https://github.com/databayt/kun.git "$HOME/kun" 2>&1 </dev/null); then
        echo "Could not clone databayt/kun:" >&2
        echo "$clone_err" >&2
        echo "If github.com is blocked on your network (proxy/VPN/firewall), that's the likely cause —" >&2
        echo "raw.githubusercontent.com can stay reachable while github.com is blocked." >&2
        exit 1
    fi
fi

BACKEND="$HOME/kun/.claude/scripts/onboarding-linux.sh"
if [[ ! -f "$BACKEND" ]]; then
    echo "Backend script missing: $BACKEND" >&2
    exit 1
fi

# ── Defaults (no questions) ─────────────────────────────────────
# Role is a label only: `curl ... | bash -s -- content`. A typo is corrected, not fatal.
ROLE="${1:-engineer}"
case "$ROLE" in
    engineer|business|content|ops) ;;
    *) ROLE="engineer" ;;
esac
REPOS_DIR="$HOME"; state_set reposDir "$REPOS_DIR"
HOGWARTS_DEV=$(state_get hogwartsDev)   # set via state only; no dialog
BACKEND_ARGS=("$ROLE" "--quiet")
[[ "$HOGWARTS_DEV" == "1" ]] && BACKEND_ARGS+=("--hogwarts-dev")

if [[ "$DRY_RUN" == "1" ]]; then
    echo "Dry run — would run: bash $BACKEND ${BACKEND_ARGS[*]} </dev/null"
    echo "         then: org invite accept, Kun app profile, Kun app AppImage install + open"
    zt_prompt_report
    exit 0
fi

# =============================================================================
# Install — the full backend (foundation, GitHub device login, repos, engine)
# =============================================================================
notify "Installing" "~10-15 min in terminal"
echo ""
echo "════════════════════════════════════════════════════"
echo " Databayt Setup — Install in Progress"
echo "════════════════════════════════════════════════════"
echo " You can minimize this terminal and do other work."
echo "════════════════════════════════════════════════════"
echo ""

export PATH="$HOME/.local/bin:$PATH"

# stdin is closed: under `curl | bash` it is the rest of this script, which gh or any
# prompt would otherwise swallow. sudo reads /dev/tty itself.
set +e
bash "$BACKEND" "${BACKEND_ARGS[@]}" </dev/null
BACKEND_RC=$?
set -e
if [[ "$BACKEND_RC" -ne 0 ]]; then
    echo "" >&2
    echo "Install hit an issue (exit $BACKEND_RC). Re-run the same command — it resumes where it stopped." >&2
    exit "$BACKEND_RC"
fi
state_set silentBatch "done"
_nodev=$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -n1)
export PATH="$HOME/.local/bin:$HOME/.nvm/versions/node/$_nodev/bin:$PATH"

# ── Identity, back to back ──────────────────────────────────────
echo ""
echo "Identity"
if command -v gh >/dev/null 2>&1; then
    zt_org_accept databayt </dev/null || true
    GH_LOGIN=$(gh api user --jq .login 2>/dev/null || true)
    if [[ -n "$GH_LOGIN" ]]; then
        state_set githubLogin "$GH_LOGIN"
        zt_profile_write "$GH_LOGIN" "$HOME/kun" || true
    fi
fi

# =============================================================================
# Finish (no dialogs: optional items live in the Kun app)
# =============================================================================
# VS Code Claude extension — auto-install
if command -v code >/dev/null 2>&1 && [[ "$(state_get vsCodeExt)" != "1" ]]; then
    if code --list-extensions 2>/dev/null | grep -q "anthropic.claude-code"; then
        state_set vsCodeExt "1"
    else
        code --install-extension anthropic.claude-code >/dev/null 2>&1 && state_set vsCodeExt "1" || true
    fi
fi

if [[ "${KUN_NO_APP:-}" != "1" && "${KUN_APP_FAILED:-}" != "1" ]]; then
    notify "Installing" "the Kun app"
    if install_kun_app; then
        state_set kunApp "1"
    else
        echo "Could not install the Kun app automatically. Download it from $KUN_DOWNLOAD_PAGE" >&2
    fi
fi


# Summary (terminal only)
echo ""
echo "════════════════════════════════════════════════════"
echo " Setup complete"
echo "════════════════════════════════════════════════════"
for _t in git node pnpm gh claude; do
    if command -v "$_t" >/dev/null 2>&1; then echo "  ✓ $_t"; else echo "  · $_t missing — the Kun app will fix it"; fi
done
if zt_claude_logged_in; then echo "  ✓ Claude signed in"; else echo "  · Claude sign-in: optional, in the Kun app (Setup)"; fi
echo "  Open a new terminal for launchers: 'c' = Claude Code · 'a' = Antigravity"
echo ""
zt_prompt_report
echo ""

state_set lastStep "done"
state_set timestamp "$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# Open the app last, detached, only when a display is present — its opening is the finish.
if [[ "${KUN_NO_APP:-}" != "1" && -x "$KUN_APPIMAGE" && ( -n "${DISPLAY:-}" || -n "${WAYLAND_DISPLAY:-}" ) ]]; then
    nohup "$KUN_APPIMAGE" --appimage-extract-and-run >/dev/null 2>&1 &
    disown 2>/dev/null || true
fi
