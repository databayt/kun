#!/bin/bash
# =============================================================================
# Quiet Wizard — macOS Installer
# =============================================================================
# App-first (kun#254): by default this downloads the Kun app, opens it and exits — the app
# runs the install itself (bootstrap/CONTRACT.md). Below that, the terminal flow (kun#247)
# is the fallback (KUN_NO_APP=1, no GUI, or the app fails): three touches, then the app
# opens and its agent heals the rest:
#   1. paste the one-liner  2. the Mac password, once  3. approve the GitHub device
#   code in the browser (that page also offers sign-up). No dialogs, no questions.
# Claude sign-in is an optional item in the Kun app, not part of this installer.
#
# Bootstrap:
#   curl -fsSL https://kun.databayt.org/install | bash
# Direct:
#   bash <(curl -fsSL https://raw.githubusercontent.com/databayt/kun/main/.claude/scripts/installer.sh)
#
# State file at: ~/Library/Application Support/Databayt/installer-state.json
# (auto-resumes from last completed step)
# =============================================================================

set -e

# ── State file ──────────────────────────────────────────────────
STATE_DIR="$HOME/Library/Application Support/Databayt"
STATE_FILE="$STATE_DIR/installer-state.json"
mkdir -p "$STATE_DIR"

state_get() {
    [[ -f "$STATE_FILE" ]] || { echo ""; return; }
    /usr/bin/python3 -c "import json,sys; d=json.load(open('$STATE_FILE')); print(d.get('$1',''))" 2>/dev/null
}
state_set() {
    /usr/bin/python3 -c "
import json, os
p = '$STATE_FILE'
d = json.load(open(p)) if os.path.exists(p) else {}
d['$1'] = '$2'
json.dump(d, open(p, 'w'), indent=2)
"
}

notify() {
    osascript -e "display notification \"$1\" with title \"Databayt Setup\" subtitle \"$2\"" 2>/dev/null || true
}

# ── Shared helpers (lib/zero-touch.sh) ──────────────────────────
# Before the clone exists, the lib comes from a local checkout if there is one,
# otherwise straight from raw GitHub (the repo is public).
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

# Kun desktop app — the same app the Windows setup installs. Idempotent: skipped when
#     present (the app self-updates), opt out with KUN_NO_APP=1, and a failure here only warns.
KUN_DOWNLOAD_PAGE="https://kun.databayt.org/download"
install_kun_app() {
    local dest_dir="${KUN_APP_DIR:-/Applications}" tmp mnt dmg src
    if [[ "${KUN_NO_APP:-}" == "1" ]]; then return 0; fi
    # A RUNNING Kun is never quit or removed (the person may be mid-install in it): just open it.
    if pgrep -x Kun >/dev/null 2>&1; then
        local _running
        for _running in "$dest_dir/Kun.app" "$HOME/Applications/Kun.app" "/Applications/Kun.app"; do
            [[ -d "$_running" ]] && { KUN_APP_PATH="$_running"; break; }
        done
        echo "Kun is already running — opening it."
        return 0
    fi
    if [[ -d "$dest_dir/Kun.app" || ( -z "${KUN_APP_DIR:-}" && -d "$HOME/Applications/Kun.app" ) ]]; then
        echo "Kun app already installed — skipping download (it updates itself)."
        return 0
    fi
    if [[ -z "${KUN_APP_DIR:-}" && ! -w "$dest_dir" ]]; then
        dest_dir="$HOME/Applications"
    fi
    mkdir -p "$dest_dir" || return 1
    tmp=$(mktemp -d "${TMPDIR:-/tmp}/kun-app.XXXXXX") || return 1
    dmg="$tmp/Kun.dmg"; mnt="$tmp/mnt"; mkdir -p "$mnt"
    echo "Downloading the Kun app..."
    if ! curl -fL --retry 2 -o "$dmg" "$KUN_DOWNLOAD_PAGE/mac"; then rm -rf "$tmp"; return 1; fi
    if ! hdiutil attach -nobrowse -quiet -readonly -mountpoint "$mnt" "$dmg"; then rm -rf "$tmp"; return 1; fi
    src="$mnt/Kun.app"
    if [[ ! -d "$src" ]]; then hdiutil detach -quiet "$mnt" || true; rm -rf "$tmp"; return 1; fi
    # Only reached when Kun is not running; an older copy is replaced, never a running one.
    if [[ -d "$dest_dir/Kun.app" ]]; then
        if pgrep -x Kun >/dev/null 2>&1; then hdiutil detach -quiet "$mnt" || true; rm -rf "$tmp"; return 0; fi
        rm -rf "$dest_dir/Kun.app"
    fi
    if ! ditto "$src" "$dest_dir/Kun.app"; then hdiutil detach -quiet "$mnt" || true; rm -rf "$tmp"; return 1; fi
    hdiutil detach -quiet "$mnt" || true
    # Unsigned build: drop the quarantine flag so Gatekeeper does not block the first launch.
    xattr -dr com.apple.quarantine "$dest_dir/Kun.app" 2>/dev/null || true
    rm -rf "$tmp"
    KUN_APP_PATH="$dest_dir/Kun.app"
    echo "Kun app installed: $KUN_APP_PATH"
}
# open_kun_app — open the installed app; 0 when `open` accepted it.
open_kun_app() {
    local _app
    for _app in "${KUN_APP_PATH:-}" "/Applications/Kun.app" "$HOME/Applications/Kun.app"; do
        if [[ -n "$_app" && -d "$_app" ]]; then open "$_app" >/dev/null 2>&1 && return 0; return 1; fi
    done
    return 1
}

# ── App-first (kun#254): the default. Download the app, open it, get out of the way ──
# No sudo, no git, no clone: the Kun app runs bootstrap/privileged-mac.sh (the one system
# password dialog) and bootstrap/from-app-mac.sh itself. Terminal flow below is the fallback:
# KUN_NO_APP=1, no GUI session (SSH / not Aqua), or the download / open fails.
if [[ "${KUN_NO_APP:-}" != "1" ]] && zt_has_gui && zt_app_installs; then
    echo "Opening the Kun app..."
    # No state_set here: /usr/bin/python3 on a fresh Mac pops the developer-tools dialog.
    if install_kun_app && open_kun_app; then
        echo "Kun is open — it takes it from here"
        echo ""
        zt_prompt_report
        exit 0
    fi
    KUN_APP_FAILED=1
    echo "Could not open the Kun app — continuing in this terminal." >&2
fi


# ── Touch 2: the Mac password, once ─────────────────────────────
zt_sudo_start || echo "  · No admin rights — continuing; some installs may fail." >&2

# ── Bootstrap: ensure git, then clone kun ───────────────────────
# git is needed to clone the repo that installs git, so the Command Line Tools
# (which ship git) go first — installed headless, no system dialog.
if ! zt_clt_ensure; then
    echo "Setup needs git (Xcode Command Line Tools), which did not install." >&2
    echo "Re-run: curl -fsSL https://kun.databayt.org/install | bash" >&2
    exit 1
fi
if ! command -v git >/dev/null 2>&1 || ! git --version >/dev/null 2>&1; then
    echo "Setup needs git, which is not ready yet. Re-run: curl -fsSL https://kun.databayt.org/install | bash" >&2
    exit 1
fi

# ── Clone kun if not present (public repo, plain https) ─────────
if [[ ! -d "$HOME/kun" ]]; then
    notify "Cloning kun repo..." "Setting up"
    if ! clone_err=$(git clone https://github.com/databayt/kun.git "$HOME/kun" 2>&1); then
        echo "$clone_err" >&2
        echo "Setup failed: could not clone databayt/kun. If github.com is blocked on your network (proxy/VPN/firewall), that is the likely cause." >&2
        exit 1
    fi
fi

BACKEND="$HOME/kun/.claude/scripts/onboarding-mac.sh"
if [[ ! -f "$BACKEND" ]]; then
    echo "Setup failed: backend script missing: ~/kun/.claude/scripts/onboarding-mac.sh" >&2
    exit 1
fi

# =============================================================================
# ACT 1 — Defaults (no questions)
# =============================================================================
# Role is a label only: `curl ... | bash -s -- content`. A typo is corrected, not fatal.
ROLE="${1:-engineer}"
case "$ROLE" in
    engineer|business|content|ops) ;;
    *) ROLE="engineer" ;;
esac
# Repos live in the home root and every agent is installed — decided here, not asked.
REPOS_DIR="$HOME"; state_set reposDir "$REPOS_DIR"
AGENTS_SEL="all";  state_set agents "$AGENTS_SEL"

# =============================================================================
# ACT 2 — Silent batch + identity (terminal; notifications on phase transitions)
# =============================================================================
notify "Starting install..." "~10 minutes"

echo ""
echo "════════════════════════════════════════════════════"
echo " Databayt Setup — Install in Progress"
echo "════════════════════════════════════════════════════"
echo " You can minimize this terminal and do other work."
echo "════════════════════════════════════════════════════"
echo ""

export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

# Resume: a finished batch is not repeated while its tools are still there
# (set KUN_FORCE=1 to redo it).
BACKEND_RC=0
if [[ "$(state_get silentBatch)" == "done" && "${KUN_FORCE:-}" != "1" ]] && \
   command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1 && command -v claude >/dev/null 2>&1; then
    echo "Core tools already installed — resuming at the identity step."
else
    # Backend: bootstrap only (CLT, Homebrew, git, gh + GitHub login, node, pnpm,
    # Claude Code CLI). Everything else is the Kun app's readiness list.
    set +e
    # </dev/null: under `curl | bash` stdin is the rest of this script; no child may read it.
    bash "$BACKEND" "$ROLE" --bootstrap --quiet </dev/null 2> >(while IFS= read -r line; do
        echo "$line" >&2
        if [[ "$line" == PROGRESS:* ]]; then
            IFS=':' read -r _ phase label <<< "$line"
            notify "Phase $phase" "$label"
        fi
    done)
    BACKEND_RC=$?
    set -e
    if [[ "$BACKEND_RC" -ne 0 ]]; then
        echo "" >&2
        echo "Install hit an issue (exit $BACKEND_RC). Re-run the same command — it resumes where it stopped." >&2
        exit "$BACKEND_RC"
    fi
    state_set silentBatch "done"
fi
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

# ── Identity, back to back ──────────────────────────────────────
echo ""
echo "Identity"
# databayt org invite: accept it ourselves. Never blocks: no invite is fine,
# the kun clone is public and private repos come later through the app.
if command -v gh >/dev/null 2>&1; then
    zt_org_accept databayt || true
    GH_LOGIN=$(gh api user --jq .login 2>/dev/null || true)
    # Profile → the Kun app's settings (machines/<login>.json), so it opens as the right person.
    if [[ -n "$GH_LOGIN" ]]; then
        state_set githubLogin "$GH_LOGIN"
        zt_profile_write "$(zt_machine_login "$GH_LOGIN" "$HOME/kun")" "$HOME/kun" || true
    fi
fi

# =============================================================================
# ACT 3 — Finish (no dialogs: optional items live in the Kun app)
# =============================================================================
# VS Code Claude extension — auto-install if `code` is on PATH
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
echo "  The Kun app finishes the rest (repos, agents, tools)."
echo ""
zt_prompt_report
echo ""

state_set lastStep "done"
state_set timestamp "$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# Open the app last — its opening is the finish.
if [[ "${KUN_NO_APP:-}" != "1" ]]; then
    for _app in "${KUN_APP_PATH:-}" "/Applications/Kun.app" "$HOME/Applications/Kun.app"; do
        if [[ -n "$_app" && -d "$_app" ]]; then open "$_app" >/dev/null 2>&1 || true; break; fi
    done
fi
