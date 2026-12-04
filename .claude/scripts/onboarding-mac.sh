#!/bin/bash
# =============================================================================
# Computer Onboarding — macOS
# =============================================================================
# Fresh Mac to fully working dev environment in one command.
#
# Usage:
#   bash onboarding-mac.sh <role> [gist_id] [flags]
#
# Flags:
#   --agents=all|code,desktop,agy,opencode,hermes   which agents to install (default all)
#   --detect-only                                     print the scan table and exit
#   --dry-run                                         print what would install and exit
#   --doctor                                          scan + full health audit + fix hints, change nothing
#   --bootstrap                                       zero-touch core only (kun#247): Xcode CLT, Homebrew, git,
#                                                     gh + GitHub login, node, pnpm, Claude Code CLI. The Kun
#                                                     app's readiness list heals the rest.
#   --from-app                                        (with --bootstrap) run by the Kun app (kun#254): no sudo, no
#                                                     stdin, no browser, Homebrew with NONINTERACTIVE (the root
#                                                     step already ran), and the contract lines of
#                                                     bootstrap/CONTRACT.md §4 instead of coloured text.
#   --quiet --repos-dir <p> --essentials-only --hogwarts-dev --name --email
#
# Examples:
#   bash onboarding-mac.sh engineer abc123              # Full dev + secrets
#   bash onboarding-mac.sh --detect-only                # Scan, change nothing
#   bash onboarding-mac.sh --dry-run --agents=opencode,hermes
#   bash onboarding-mac.sh engineer --agents=code,desktop
#
# Roles:
#   engineer — WebStorm, all repos, Claude Code CLI, hogwarts local dev
#   content  — Claude Desktop, translation, content tools
#   ops      — Monitoring, costs, incident tools
#   business — Proposals, pricing, client workflows
#
# One-liner (copy-paste on a fresh Mac):
#   git clone https://github.com/databayt/kun.git ~/kun && bash ~/kun/.claude/scripts/onboarding-mac.sh engineer
#
# Duration: ~15-20 minutes (mostly downloads)
# =============================================================================

set -e

# Parse args — positional <role> [gist_id] plus optional flags
ROLE="" GIST_ID="" QUIET=0 GIT_NAME_ARG="" GIT_EMAIL_ARG=""
ALL_REPOS=1 REPOS_DIR="$HOME" HOGWARTS_DEV=0
AGENTS_SEL="all" DETECT_ONLY=0 DRY_RUN=0 DOCTOR=0 BOOTSTRAP=0 FROM_APP=0
while [[ $# -gt 0 ]]; do
    case "$1" in
        --quiet)            QUIET=1; shift ;;
        --name)             GIT_NAME_ARG="$2"; shift 2 ;;
        --email)             GIT_EMAIL_ARG="$2"; shift 2 ;;
        --repos-dir)        REPOS_DIR="$2"; shift 2 ;;
        --essentials-only)  ALL_REPOS=0; shift ;;
        --hogwarts-dev)     HOGWARTS_DEV=1; shift ;;
        --agents=*)         AGENTS_SEL="${1#--agents=}"; shift ;;
        --agents)           AGENTS_SEL="$2"; shift 2 ;;
        --detect-only)      DETECT_ONLY=1; shift ;;
        --dry-run)          DRY_RUN=1; shift ;;
        --doctor)           DOCTOR=1; shift ;;
        --bootstrap)        BOOTSTRAP=1; shift ;;
        --from-app)         FROM_APP=1; BOOTSTRAP=1; shift ;;
        --*)                echo "Unknown flag: $1" >&2; exit 1 ;;
        *)
            if [[ -z "$ROLE" ]]; then ROLE="$1"
            elif [[ -z "$GIST_ID" ]]; then GIST_ID="$1"
            fi
            shift ;;
    esac
done
mkdir -p "$REPOS_DIR" 2>/dev/null || true

# Wrapper-friendly progress marker (parsed by installer.sh for the progress dialog)
if [[ "$QUIET" == "1" ]]; then
    export NONINTERACTIVE=1
    export HOMEBREW_NO_AUTO_UPDATE=1
    export HOMEBREW_NO_ENV_HINTS=1
fi

# Colors
R='\033[0;31m' G='\033[0;32m' Y='\033[1;33m' B='\033[0;34m'
D='\033[2m' BD='\033[1m' NC='\033[0m'
if [[ "$FROM_APP" == "1" ]]; then
    R='' G='' Y='' B='' D='' BD='' NC=''
    exec </dev/null                    # the app run never reads stdin
    export NONINTERACTIVE=1 HOMEBREW_NO_SUDO=1 HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_ENV_HINTS=1
    export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
fi

# Contract events (bootstrap/CONTRACT.md §4) — no-ops outside --from-app.
ev_ok()   { [[ "$FROM_APP" == "1" ]] && echo "STEP_OK:$1"; return 0; }
ev_fail() { [[ "$FROM_APP" == "1" ]] && echo "STEP_FAIL:$1:$2"; return 0; }

pass() { echo -e "  ${G}✓${NC} $1"; }
fail() { echo -e "  ${R}✗${NC} $1"; ERRORS=$((ERRORS + 1)); }
info() { echo -e "  ${D}·${NC} $1"; }

# Open a URL in the default browser; macOS has 'open' on every system.
open_url() { open "$1" >/dev/null 2>&1 & }
# Copy text to the macOS clipboard.
copy_clipboard() { printf '%s' "$1" | pbcopy >/dev/null 2>&1; }

# Heartbeat for long installs (--from-app only): PROGRESS:<phase>:<label> every 30 s until hb_stop.
HB_PID=""
hb_start() {
    [[ "$FROM_APP" == "1" ]] || return 0
    ( while sleep 30; do echo "PROGRESS:$1:$2"; done ) &
    HB_PID=$!
}
hb_stop() {
    [[ -n "$HB_PID" ]] && { kill "$HB_PID" 2>/dev/null; wait "$HB_PID" 2>/dev/null; HB_PID=""; }
    return 0
}

# Smart brew install — skip if up-to-date, upgrade if outdated, install if missing.
# Most teammates already have Chrome/WebStorm/VS Code; this avoids reinstall churn
# while still keeping everything current. Pass "--cask" as $2 for cask installs.
brew_smart() {
    local pkg="$1"
    local cask=""
    [[ "${2:-}" == "--cask" ]] && cask="--cask"
    [[ "$FROM_APP" == "1" ]] && echo "PROGRESS:foundation:$pkg"
    hb_start foundation "$pkg"
    brew_smart_inner "$pkg" "$cask"
    hb_stop
}
# shellcheck disable=SC2086  # $cask is empty or the single word --cask
brew_smart_inner() {
    local pkg="$1" cask="$2"
    if brew list $cask "$pkg" &>/dev/null; then
        if brew outdated $cask "$pkg" 2>/dev/null | grep -q "^$pkg"; then
            info "$pkg outdated — upgrading..."
            brew upgrade $cask "$pkg" &>/dev/null && pass "$pkg upgraded" || pass "$pkg present (upgrade failed)"
        else
            pass "$pkg up to date"
        fi
        ev_ok "${pkg%%@*}"
    else
        info "Installing $pkg..."
        if brew install $cask "$pkg" &>/dev/null; then pass "$pkg installed"; ev_ok "${pkg%%@*}"
        else fail "$pkg install failed"; ev_fail "${pkg%%@*}" "brew install $pkg failed"; fi
    fi
}

# Smart npm -g install — always pulls @latest (idempotent: noop if already latest,
# upgrade otherwise). Prints before→after so re-runs are honest about churn.
npm_global_smart() {
    local pkg="$1" cmd="${2:-$1}"
    local before=""
    command -v "$cmd" &>/dev/null && before=$("$cmd" --version 2>/dev/null | head -1)
    [[ "$FROM_APP" == "1" ]] && echo "PROGRESS:foundation:$pkg"
    hb_start foundation "$pkg"
    npm install -g "${pkg}@latest" --silent >/dev/null 2>&1
    hb_stop
    if command -v "$cmd" &>/dev/null; then
        local after=$("$cmd" --version 2>/dev/null | head -1)
        if [[ -z "$before" ]]; then
            pass "$cmd installed ($after)"
        elif [[ "$before" != "$after" ]]; then
            pass "$cmd upgraded ($before → $after)"
        else
            pass "$cmd up to date ($after)"
        fi
        ev_ok "$cmd"
    else
        fail "$cmd install failed"; ev_fail "$cmd" "npm install -g $pkg failed"
    fi
}
STEP_TOTAL=8
[[ "$BOOTSTRAP" == "1" ]] && STEP_TOTAL=3
step() {
    echo ""
    echo -e "${BD}[$1/$STEP_TOTAL]${NC} ${B}$2${NC}"
    # Machine-parseable progress line for wrapper UIs (stderr so it doesn't pollute stdout)
    if [[ "$FROM_APP" == "1" ]]; then
        # Named phases (CONTRACT.md §4): --from-app is always --bootstrap, whose steps are 1 foundation, 2 github, 3 agents.
        local _phase="agents"
        case "$1" in 1) _phase="foundation" ;; 2) _phase="github" ;; esac
        echo "PROGRESS:$_phase:$2"
    else echo "PROGRESS:$1/$STEP_TOTAL:$2" >&2; fi
}

# ── Validate ────────────────────────────────────────────────────
# Role is a label only — every machine gets the full config. Default to "engineer"
# when omitted, keep validating explicit values for backward compat with old callers.
if [[ -z "$ROLE" ]]; then
    ROLE="engineer"
fi

if [[ "$(uname)" != "Darwin" ]]; then
    echo -e "${R}This script is for macOS. Use onboarding-windows.ps1 for Windows.${NC}"
    exit 1
fi

if [[ "$ROLE" != "engineer" && "$ROLE" != "business" && "$ROLE" != "content" && "$ROLE" != "ops" ]]; then
    echo -e "${R}Invalid role: $ROLE${NC}"
    echo "Valid: engineer (default), business, content, ops"
    echo ""
    echo "Usage: bash onboarding-mac.sh [role] [--quiet] [--repos-dir <dir>] [--hogwarts-dev]"
    echo "One-liner:"
    echo "  git clone https://github.com/databayt/kun.git ~/kun && bash ~/kun/.claude/scripts/onboarding-mac.sh"
    exit 1
fi

ERRORS=0

# Shared zero-touch helpers (prompt counter, headless CLT) — same lib the installer uses.
# shellcheck disable=SC1090
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/zero-touch.sh"
zt_init

# Claude Code CLI — native installer (auto-updates in background, per
# code.claude.com/docs/en/setup). curl install.sh is idempotent: re-runs detect
# existing install and just refresh. Shared by the full run (phase 5) and --bootstrap.
install_claude_cli() {
    if ! command -v claude &>/dev/null; then
        info "Installing Claude Code CLI..."
        curl -fsSL https://claude.ai/install.sh | bash
        export PATH="$HOME/.local/bin:$PATH"
        if ! grep -q ".local/bin" "$HOME/.zshrc" 2>/dev/null; then
            echo '' >> "$HOME/.zshrc"
            echo '# Claude Code' >> "$HOME/.zshrc"
            echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.zshrc"
        fi
        if command -v claude &>/dev/null; then
            pass "Claude Code CLI installed ($(claude --version 2>/dev/null | head -1))"; ev_ok "claude.cli"
        else
            fail "Claude Code CLI install failed"; ev_fail "claude.cli" "the Claude Code installer left no claude on PATH"
        fi
    else
        pass "Claude Code CLI ($(claude --version 2>/dev/null | head -1)) — auto-updates in background"; ev_ok "claude.cli"
    fi
}

# Agent fleet library — detection, alias block, opencode bypass config
# shellcheck disable=SC1090
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/agents.sh"

echo ""
echo -e "${BD}Computer Onboarding — macOS${NC}"
echo -e "Role: ${G}$ROLE${NC} · Agents: ${G}$AGENTS_SEL${NC}"

# =============================================================================
# PHASE 0: Scan — detect first, install only the delta
# =============================================================================
if [[ "$BOOTSTRAP" == "1" && "$DETECT_ONLY" != "1" && "$DOCTOR" != "1" ]]; then
    # Bootstrap skips the scan: its only job is the zero-touch core.
    if [[ "$DRY_RUN" == "1" && "$FROM_APP" == "1" ]]; then
        echo "# dry run — the contract lines --bootstrap --from-app would emit (nothing is executed)"
        echo "PROGRESS:foundation:System Foundation — Xcode CLT, Homebrew, Git, Node.js, pnpm"
        echo "PROGRESS:foundation:<package>   # before each install, then a heartbeat every 30 s while it runs"
        for _id in clt brew git gh node jq pnpm; do echo "STEP_OK:$_id   # or STEP_FAIL:$_id:<message>"; done
        echo "PROGRESS:github:GitHub — SSH key, authentication, git config"
        echo "STEP_OK:ssh.key"
        echo "TOUCH:github-device   # only when gh is not signed in yet"
        echo "GH_CODE:XXXX-XXXX     # the moment gh prints its one-time code; no browser is opened"
        echo "GH_DONE:<login>"
        echo "STEP_OK:gh.auth   # or STEP_FAIL:gh.auth:timed out after 15 min"
        echo "STEP_OK:git.identity"
        echo "PROGRESS:agents:Claude Code CLI"
        echo "STEP_OK:claude.cli"
        exit 0
    fi
    if [[ "$DRY_RUN" == "1" ]]; then
        echo -e "${BD}Dry run — --bootstrap would run only:${NC}"
        echo "  [1/3] System Foundation — Xcode CLT (headless), Homebrew, git, gh, node, jq, pnpm"
        echo "  [2/3] GitHub — gh auth login -p https -w (code auto-copied), git identity from gh"
        echo "  [3/3] Claude Code CLI"
        echo -e "${D}Skipped: applications, repo clones, other agents, kun engine, hogwarts, health check (the Kun app readiness list covers them).${NC}"
        exit 0
    fi
else
    agents_detect_all
fi

if [[ "$DETECT_ONLY" == "1" ]]; then
    exit 0
fi
if [[ "$DOCTOR" == "1" ]]; then
    # Doctor = the scan above + the full engine health audit + targeted fix
    # hints. Diagnoses everything, changes nothing.
    echo ""
    echo -e "${BD}Doctor — engine health${NC}"
    if [[ -f "$HOME/.claude/scripts/health.sh" ]]; then
        bash "$HOME/.claude/scripts/health.sh" || true
    else
        info "~/.claude not provisioned yet — run this script without --doctor to install"
    fi
    # Readiness catalog (.claude/machine/readiness.json) — the same steps the Machine app tracks
    KUN_READY=""
    for d in "$HOME/kun" "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." 2>/dev/null && pwd)"; do
        [[ -x "$d/.claude/scripts/kun-ready" ]] && { KUN_READY="$d/.claude/scripts/kun-ready"; break; }
    done
    if [[ -n "$KUN_READY" ]] && command -v jq >/dev/null 2>&1; then
        echo ""
        echo -e "${BD}Doctor — readiness catalog${NC}"
        bash "$KUN_READY" --all || true
    fi
    # Awareness + self-improvement (2026-11-01): what is happening on this machine, and what
    # kun would improve — both zero tokens.
    if command -v node >/dev/null 2>&1 && [[ -f "$HOME/kun/.claude/scripts/aware.mjs" ]]; then
        echo ""
        echo -e "${BD}Doctor — awareness${NC}"
        KUN_AWARE_NO_NOTIFY=1 node "$HOME/kun/.claude/scripts/aware.mjs" --refresh 2>/dev/null || info "awareness snapshot failed"
        node "$HOME/kun/.claude/scripts/resolve.mjs" --test 2>/dev/null | head -1 || true
    fi
    echo ""
    echo -e "${BD}Fix hints${NC}"
    echo -e "  ${D}missing agent lane      → re-run with --agents=<lane>${NC}"
    echo -e "  ${D}engine config drift     → cd ~/kun && git pull && bash .claude/scripts/setup.sh --quiet${NC}"
    echo -e "  ${D}stale heartbeat         → bash ~/.claude/scripts/maintain.sh --install${NC}"
    echo -e "  ${D}browser MCP down        → /mcp-doctor inside Claude Code${NC}"
    echo -e "  ${D}CLI self-check          → claude doctor${NC}"
    echo -e "  ${D}router / awareness      → node ~/kun/.claude/scripts/resolve.mjs --build · node ~/kun/.claude/scripts/aware.mjs${NC}"
    exit 0
fi
if [[ "$DRY_RUN" == "1" ]]; then
    echo -e "${BD}Dry run — a real run with --agents=$AGENTS_SEL would install:${NC}"
    DELTA=$(agents_delta "$AGENTS_SEL")
    if [[ -n "$DELTA" ]]; then
        echo "$DELTA" | sed 's/^/  · /'
    else
        echo "  (nothing — the selected agents are already fully provisioned)"
    fi
    echo -e "${D}Plus the standard idempotent phases: system tools, apps, GitHub auth, repo clones, kun engine, health.${NC}"
    exit 0
fi

# =============================================================================
# PHASE 1: System Foundation
# =============================================================================
step "1" "System Foundation — Xcode CLT, Homebrew, Git, Node.js, pnpm"

# Xcode Command Line Tools — headless (no system dialog, no `read`); the dialog
# is only the fallback inside zt_clt_ensure.
if xcode-select -p &>/dev/null; then
    pass "Xcode CLT"; ev_ok "clt"
elif [[ "$FROM_APP" == "1" ]]; then
    # The root step (privileged-mac.sh) installs them; no sudo and no dialog from here.
    fail "Xcode Command Line Tools missing — the administrator step did not run"
    ev_fail "clt" "Command Line Tools missing (the administrator step did not finish)"
else
    info "Installing Xcode Command Line Tools..."
    zt_clt_ensure || fail "Xcode Command Line Tools did not install"
fi

# Homebrew. Apple Silicon: /opt/homebrew. Intel: only an existing /usr/local Homebrew works —
# Homebrew's current install.sh aborts on Intel macOS ("only supported on Apple Silicon"), so
# say so now instead of failing midway.
brew_shellenv() {
    local b
    for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do
        if [[ -x "$b" ]]; then
            eval "$("$b" shellenv)"
            grep -qs 'brew shellenv' "$HOME/.zprofile" 2>/dev/null || echo "eval \"\$($b shellenv)\"" >> "$HOME/.zprofile"
            return 0
        fi
    done
    return 1
}
command -v brew &>/dev/null || brew_shellenv || true
if ! command -v brew &>/dev/null; then
    if [[ "$(sysctl -n hw.optional.arm64 2>/dev/null)" != "1" ]]; then
        _intel_msg="Intel Macs need Homebrew installed by hand first (docs.brew.sh/Installation) - Homebrew's installer no longer supports Intel, so this Mac cannot be set up automatically"
        ev_fail "brew" "$_intel_msg"
        [[ "$FROM_APP" == "1" ]] && echo "FAILED:$_intel_msg" || echo -e "${R}$_intel_msg${NC}"
        exit 1
    fi
    info "Installing Homebrew..."
    # --from-app: HOMEBREW_NO_SUDO=1 (set above) + the prefix the root step already created
    # and chowned means Homebrew's install.sh needs no sudo at all (it runs its mkdir/chown
    # directly when they are no-ops, and skips /etc/paths.d, which the root step wrote).
    brew_log=$(mktemp "${TMPDIR:-/tmp}/kun-brew.XXXXXX"); brew_sh="$brew_log.sh"; brew_rc=0
    if ! curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh -o "$brew_sh"; then
        brew_rc=1; echo "could not download Homebrew's installer (is raw.githubusercontent.com reachable?)" > "$brew_log"
    elif [[ "$FROM_APP" == "1" ]]; then
        [[ "$FROM_APP" == "1" ]] && echo "PROGRESS:foundation:Homebrew"
        hb_start foundation "Homebrew"
        NONINTERACTIVE=1 /bin/bash "$brew_sh" </dev/null >"$brew_log" 2>&1 || brew_rc=$?
        hb_stop
    else
        NONINTERACTIVE=1 /bin/bash "$brew_sh" </dev/null 2>&1 | tee "$brew_log"; brew_rc=${PIPESTATUS[0]}
    fi
    brew_shellenv || true
    if command -v brew &>/dev/null; then pass "Homebrew installed"; ev_ok "brew"
    else
        brew_tail=$(grep -v '^[[:space:]]*$' "$brew_log" 2>/dev/null | tail -n 4 | tr '\n' ' ' | cut -c1-400)
        fail "Homebrew install failed (exit $brew_rc)"
        ev_fail "brew" "Homebrew did not install (exit $brew_rc): ${brew_tail:-no output}"
    fi
    rm -f "$brew_log" "$brew_sh"
else
    pass "Homebrew"; ev_ok "brew"
fi

# Git (ships with Xcode CLT but brew can keep it fresher)
brew_smart git

# GitHub CLI
brew_smart gh

# Node.js — pin to LTS major (Node 24 Krypton as of 2026). brew_smart handles
# install + upgrade; the link step is idempotent so safe to run every time.
brew_smart node@24
brew_smart jq               # setup.sh + kun-ready read JSON through jq
if [[ "$BOOTSTRAP" != "1" ]]; then
brew_smart tesseract        # OCR for the `textbook` skill (scanned / unmapped-font PDFs)
brew_smart tesseract-lang   # Arabic, French … language data for tesseract
brew_smart uv               # MarkItDown MCP (`uv tool install markitdown-mcp`) + Python lanes
brew_smart ffmpeg           # media library, /edit, /record, /shoot
brew_smart tmux             # devices.sh keeps the Remote Control server alive in tmux
brew_smart colima           # Docker runtime for the Cloudflare Containers deploy lane
brew_smart docker           # docker CLI (talks to colima)
fi
brew link --overwrite --force node@24 &>/dev/null || true

# pnpm + Vercel CLI — @latest is idempotent (noop if already latest)
npm_global_smart pnpm
[[ "$BOOTSTRAP" == "1" ]] || npm_global_smart vercel

# =============================================================================
# PHASE 2: Applications
# =============================================================================
if [[ "$BOOTSTRAP" != "1" ]]; then
step "2" "Applications"

# IDEs + browser on every machine — full workstation regardless of role.
# brew_smart skips if already present + up-to-date, upgrades if outdated.
brew_smart webstorm --cask
brew_smart visual-studio-code --cask
brew_smart google-chrome --cask
fi

# =============================================================================
# PHASE 3: GitHub
# =============================================================================
if [[ "$BOOTSTRAP" == "1" ]]; then
    step "2" "GitHub — SSH key, authentication, git config"
else
    step "3" "GitHub — SSH key, authentication, git config"
fi

# Remember if git identity is already set; we'll backfill from gh api user later
# (after auth) if it isn't. Placing this after auth lets the universal wizard skip
# asking for name/email up front.
EXISTING_GIT_NAME=$(git config --global user.name 2>/dev/null || echo "")

# SSH key — comment is metadata only; gh auth ties it to the right user later
if [[ ! -f "$HOME/.ssh/id_ed25519" ]]; then
    info "Generating SSH key..."
    mkdir -p "$HOME/.ssh"
    ssh-keygen -t ed25519 -C "databayt-onboarding-$(hostname -s)" -f "$HOME/.ssh/id_ed25519" -N ""
    eval "$(ssh-agent -s)" &>/dev/null
    ssh-add "$HOME/.ssh/id_ed25519" 2>/dev/null
    # macOS: add to ssh config for Keychain persistence
    if [[ ! -f "$HOME/.ssh/config" ]] || ! grep -q "AddKeysToAgent" "$HOME/.ssh/config" 2>/dev/null; then
        cat >> "$HOME/.ssh/config" << 'SSHCFG'
Host *
  AddKeysToAgent yes
  UseKeychain yes
  IdentityFile ~/.ssh/id_ed25519
SSHCFG
    fi
    pass "SSH key generated"
else
    pass "SSH key exists"
fi
ev_ok "ssh.key"

# GitHub auth
if [[ "$FROM_APP" == "1" ]] && ! gh auth status &>/dev/null 2>&1; then
    # The app shows the code and opens its own github-device page. No browser from here:
    # with stdin closed and stdout a file, gh prints the code and never opens one
    # (BROWSER/GH_BROWSER=true makes sure of it).
    zt_touch "github-device"
    ghout=$(mktemp)
    BROWSER=true GH_BROWSER=true gh auth login -h github.com -p https -w -s read:org,user,admin:public_key </dev/null >"$ghout" 2>&1 &
    gh_pid=$!
    gh_code=""
    gh_wait=0
    gh_start=$SECONDS
    gh_timed_out=0
    # gh prints "! First copy your one-time code: XXXX-XXXX": anchor on that line, not on any 4-4 token.
    gh_code_of() { grep -i 'one-time code' "$ghout" 2>/dev/null | grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}' | head -1 || true; }
    while kill -0 "$gh_pid" 2>/dev/null; do
        if [[ -z "$gh_code" ]]; then
            gh_code=$(gh_code_of)
            [[ -n "$gh_code" ]] && echo "GH_CODE:$gh_code"
        fi
        sleep 0.3
        gh_wait=$((gh_wait + 1))
        [[ $((gh_wait % 100)) -eq 0 ]] && echo "PROGRESS:github:GitHub sign-in (waiting for you)"
        if [[ $((SECONDS - gh_start)) -ge 900 ]]; then          # 15 min
            gh_timed_out=1
            kill "$gh_pid" 2>/dev/null
            break
        fi
    done
    wait "$gh_pid" 2>/dev/null || true
    if [[ -z "$gh_code" ]]; then
        gh_code=$(gh_code_of)
        [[ -n "$gh_code" ]] && echo "GH_CODE:$gh_code"
    fi
    rm -f "$ghout"
    if [[ "$gh_timed_out" == "1" ]]; then
        fail "GitHub sign-in timed out"; ev_fail "gh.auth" "timed out"
    elif gh auth status &>/dev/null 2>&1; then
        gh auth setup-git >/dev/null 2>&1 || true
        GH_LOGIN_NOW=$(gh api user --jq '.login' 2>/dev/null || echo "")
        pass "GitHub authenticated ($GH_LOGIN_NOW)"
        echo "GH_DONE:$GH_LOGIN_NOW"; ev_ok "gh.auth"
    else
        fail "GitHub sign-in did not complete"; ev_fail "gh.auth" "GitHub sign-in did not complete"
    fi
elif ! gh auth status &>/dev/null 2>&1; then
    info "No GitHub account? Create one free on the page that opens — then approve the code."
    zt_prompt "github-device"
    open_url "https://github.com/login/device"

    # Auto-copy the one-time XXXX-XXXX device code to the clipboard as soon
    # as gh prints it, so the user only needs to paste on the device page.
    ghout=$(mktemp)
    (
        while sleep 0.3; do
            [ -s "$ghout" ] || continue
            code=$(grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}' "$ghout" 2>/dev/null | head -1)
            if [ -n "$code" ]; then
                if copy_clipboard "$code"; then
                    printf '\n  %b✓%b One-time code %s copied to clipboard — paste it on the page.\n\n' "${G}" "${NC}" "$code"
                fi
                exit 0
            fi
        done
    ) &
    watcher_pid=$!
    if [[ "$BOOTSTRAP" == "1" ]]; then
        # Bootstrap: https + no stdin, so gh asks nothing (no "Press Enter", no SSH-key upload
        # question) and can never read the piped installer as input. The SSH key is the
        # app's github.ssh readiness step. `user` lets the installer accept the org invite.
        gh auth login -h github.com -p https -w -s read:org,user,admin:public_key </dev/null 2>&1 | tee "$ghout"
        gh auth setup-git >/dev/null 2>&1 || true
    else
        gh auth login -p ssh -w 2>&1 | tee "$ghout"
    fi
    kill "$watcher_pid" 2>/dev/null
    wait "$watcher_pid" 2>/dev/null
    rm -f "$ghout"
    pass "GitHub authenticated"
else
    GH_USER=$(gh api user --jq '.login' 2>/dev/null || echo "unknown")
    pass "GitHub authenticated ($GH_USER)"
    [[ "$FROM_APP" == "1" ]] && { echo "GH_DONE:$GH_USER"; ev_ok "gh.auth"; }
fi

# Push SSH key to GitHub (--from-app: the readiness list's github.ssh step does it with the right scope)
KEY_FP=$(ssh-keygen -lf "$HOME/.ssh/id_ed25519.pub" 2>/dev/null | awk '{print $2}')
if [[ "$FROM_APP" == "1" ]]; then
    # Silent: add the key to the account when it is not there yet (the token carries admin:public_key).
    if gh auth status &>/dev/null 2>&1 && [[ -f "$HOME/.ssh/id_ed25519.pub" ]]; then
        KEY_BODY=$(awk '{print $2}' "$HOME/.ssh/id_ed25519.pub")
        if ! gh api user/keys --jq '.[].key' 2>/dev/null | grep -qF "$KEY_BODY"; then
            gh ssh-key add "$HOME/.ssh/id_ed25519.pub" --title "kun-$(hostname -s)" >/dev/null 2>&1 || true
        fi
    fi
elif ! gh ssh-key list 2>/dev/null | grep -q "$KEY_FP"; then
    HOSTNAME=$(scutil --get ComputerName 2>/dev/null || hostname)
    gh ssh-key add "$HOME/.ssh/id_ed25519.pub" --title "databayt-$HOSTNAME" 2>/dev/null && \
        pass "SSH key added to GitHub" || info "SSH key may already exist on GitHub"
else
    pass "SSH key on GitHub"
fi

# Git identity — set only if not already configured. Priority:
#   1. --name/--email installer args (legacy compat)
#   2. existing ~/.gitconfig (idempotent re-runs)
#   3. gh api user (auto-derive from the GitHub account just authed)
#   4. $(whoami) fallback (quiet mode + gh unreachable)
if [[ -z "$EXISTING_GIT_NAME" ]]; then
    if [[ -n "$GIT_NAME_ARG" ]]; then
        GIT_NAME="$GIT_NAME_ARG"; GIT_EMAIL="$GIT_EMAIL_ARG"
        info "Git identity from installer args"
    else
        GH_LOGIN=$(gh api user --jq '.login' 2>/dev/null || echo "")
        GH_NAME=$(gh api user --jq '.name // .login' 2>/dev/null || echo "")
        GH_ID=$(gh api user --jq '.id' 2>/dev/null || echo "")
        GH_EMAIL=$(gh api user --jq '.email // empty' 2>/dev/null || echo "")
        if [[ -n "$GH_LOGIN" ]]; then
            GIT_NAME="${GH_NAME:-$GH_LOGIN}"
            if [[ -n "$GH_EMAIL" ]]; then GIT_EMAIL="$GH_EMAIL"
            elif [[ -n "$GH_ID" ]]; then GIT_EMAIL="${GH_ID}+${GH_LOGIN}@users.noreply.github.com"
            else GIT_EMAIL="${GH_LOGIN}@users.noreply.github.com"; fi
            info "Git identity auto-derived from GitHub ($GH_LOGIN)"
        else
            GIT_NAME="$(whoami)"; GIT_EMAIL="$(whoami)@$(hostname -s).local"
            info "GitHub unreachable — placeholder git identity (override later via 'git config --global')"
        fi
    fi
    git config --global user.name "$GIT_NAME"
    git config --global user.email "$GIT_EMAIL"
    pass "Git config: $GIT_NAME <$GIT_EMAIL>"
else
    GIT_EMAIL=$(git config --global user.email 2>/dev/null || echo "")
    pass "Git config: $EXISTING_GIT_NAME <$GIT_EMAIL>"
fi
ev_ok "git.identity"

if [[ "$BOOTSTRAP" != "1" ]]; then
# Pre-clone gate: must be an active member of github.com/databayt to clone private repos.
# Default gh scopes already include read:org, so this just needs the API call to succeed.
state=$(gh api user/memberships/orgs/databayt --jq .state 2>/dev/null || echo "")
if [[ -z "$state" ]]; then
    fail "Cannot check databayt org membership (token may lack read:org scope)"
    info "Run: gh auth refresh -h github.com -s read:org -w   then re-run this script"
    exit 1
elif [[ "$state" != "active" ]]; then
    fail "Not an active member of github.com/databayt"
    info "Open the invite, accept it, then re-run this script (idempotent)"
    open "https://github.com/orgs/databayt/invitations" 2>/dev/null || true
    exit 1
fi
pass "databayt org membership active"

# SSH push capability: cloning over SSH and pushing both need this. ssh -T against
# github.com always exits non-zero (they block shell), so grep the banner.
ssh_out=$(ssh -T -o StrictHostKeyChecking=accept-new -o BatchMode=yes git@github.com 2>&1 || true)
if [[ "$ssh_out" == *"successfully authenticated"* ]]; then
    pass "SSH push to GitHub works"
else
    fail "SSH not authenticated to GitHub (clone+push will fail)"
    info "Re-run: gh auth login -p ssh -w   to upload your SSH key"
    exit 1
fi
fi

# --bootstrap ends here: the Claude Code CLI, then done. Org invite, Claude sign-in
# and the Kun app profile are the installer's identity step / the app's readiness list.
if [[ "$BOOTSTRAP" == "1" ]]; then
    step "3" "Claude Code CLI"
    install_claude_cli
    echo ""
    if [[ $ERRORS -eq 0 ]]; then
        echo -e "${G}${BD}Bootstrap complete.${NC}"
    else
        echo -e "${Y}${BD}Bootstrap complete with $ERRORS issue(s)${NC}"
    fi
    # --from-app: the exit code carries the result; from-app-mac.sh prints DONE / FAILED.
    [[ "$FROM_APP" == "1" && $ERRORS -gt 0 ]] && exit 1
    exit 0
fi

# =============================================================================
# PHASE 4: Clone Repositories
# =============================================================================
step "4" "Clone Repositories"

# clone_one — silent worker. Records "<repo>\t<status>" (ok|https|exists|fail) to the
# results file. Never prints, never touches ERRORS, and ALWAYS returns 0 so a failed
# clone can't trip `set -e` when reaped by `wait`. Short lines are < PIPE_BUF, so the
# concurrent O_APPEND writes stay atomic and never interleave.
clone_one() {
    local results="$1" repo="$2" dir="$REPOS_DIR/$2"
    if [[ -d "$dir" ]]; then
        printf '%s\texists\n' "$repo" >> "$results"; return 0
    fi
    if git clone "git@github.com:databayt/$repo.git" "$dir" >/dev/null 2>&1; then
        printf '%s\tok\n' "$repo" >> "$results"
    elif git clone "https://github.com/databayt/$repo.git" "$dir" >/dev/null 2>&1; then
        printf '%s\thttps\n' "$repo" >> "$results"
    else
        printf '%s\tfail\n' "$repo" >> "$results"
    fi
    return 0
}

# Symlink helper — keeps ~/kun, ~/hogwarts etc working when REPOS_DIR is elsewhere
symlink_home() {
    local repo="$1"
    [[ "$REPOS_DIR" == "$HOME" ]] && return
    [[ -d "$REPOS_DIR/$repo" && ! -e "$HOME/$repo" ]] && \
        ln -sf "$REPOS_DIR/$repo" "$HOME/$repo" && info "~/$repo → $REPOS_DIR/$repo"
}

# clone_parallel — clone every repo concurrently in bounded batches, then report +
# symlink sequentially in canonical order. Fixed-size batches (not `wait -n`) keep this
# working on stock macOS /bin/bash 3.2. pass/fail/ERRORS run only in this parent shell.
clone_parallel() {
    local cap=4 results; results="$(mktemp)"
    local -a all=("$@"); local i n=${#all[@]} repo status
    info "Cloning $n repos (up to $cap in parallel)..."
    for (( i=0; i<n; i+=cap )); do
        for repo in "${all[@]:i:cap}"; do clone_one "$results" "$repo" & done
        wait
    done
    for repo in "$@"; do
        status="$(awk -F'\t' -v r="$repo" '$1==r{print $2; exit}' "$results")"
        case "$status" in
            ok)     pass "$repo" ;;
            https)  pass "$repo (HTTPS)" ;;
            exists) pass "$repo (exists)" ;;
            *)      fail "$repo clone failed" ;;
        esac
        symlink_home "$repo"
    done
    rm -f "$results"
}

# Every machine clones the full org — any machine can be any task.
if [[ "$ALL_REPOS" == "1" ]]; then
    clone_parallel kun hogwarts codebase catalog space shadcn radix souq mkan shifa ios-app android-app crm distributed-computer marketing
else
    clone_parallel kun hogwarts codebase
fi

# =============================================================================
# PHASE 5: Agents — Claude Code + Desktop, Antigravity, opencode, Hermes
# =============================================================================
step "5" "Agents — the c/a/o/h fleet (selected: $AGENTS_SEL)"

# Claude Code CLI — native installer (auto-updates in background, per
# code.claude.com/docs/en/setup). curl install.sh is idempotent: re-runs detect
# existing install and just refresh.
if agents_selected_contains "$AGENTS_SEL" code; then
    install_claude_cli

    # Claude Design — the design plugin (critique/handoff/accessibility beside the
    # quality keywords) + the Labs canvas MCP bridge. Idempotent; subscription-
    # covered on Max, no API spend. /design-login happens later, interactively.
    if command -v claude >/dev/null 2>&1; then
        claude plugin marketplace add anthropics/knowledge-work-plugins >/dev/null 2>&1 || true
        claude plugin install design@knowledge-work-plugins >/dev/null 2>&1 || true
        claude mcp add --scope user --transport http claude-design https://api.anthropic.com/v1/design/mcp >/dev/null 2>&1 || true
        pass "Claude Design — plugin + canvas MCP wired (auth later: /design-login)"
    fi
else
    info "Claude Code skipped (not in --agents)"
fi

# Antigravity CLI — secondary agent (`agy`). Fallback when Claude Code is
# unavailable + handles easy/cheap tasks (Gemini Flash). Native installer is
# idempotent and lands in ~/.local/bin (already on PATH from the step above).
if agents_selected_contains "$AGENTS_SEL" agy; then
    if ! command -v agy >/dev/null 2>&1; then
        info "Installing Antigravity CLI (secondary agent)..."
        curl -fsSL https://antigravity.google/cli/install.sh | bash
        export PATH="$HOME/.local/bin:$PATH"
        if command -v agy >/dev/null 2>&1; then
            pass "Antigravity CLI installed ($(agy --version 2>/dev/null | head -1))"
        else
            info "Antigravity CLI not ready (secondary agent — optional); re-run later or see docs/antigravity"
        fi
    else
        pass "Antigravity CLI ($(agy --version 2>/dev/null | head -1))"
    fi
fi

# opencode — tertiary agent. Its permission bypass is CONFIG-LEVEL (no
# --dangerously-skip-permissions flag exists): we write "permission": "allow"
# into ~/.config/opencode/opencode.json (merged, never clobbering other keys).
if agents_selected_contains "$AGENTS_SEL" opencode; then
    if ! command -v opencode >/dev/null 2>&1; then
        info "Installing opencode (tertiary agent)..."
        curl -fsSL https://opencode.ai/install | bash || info "opencode installer failed — optional lane, continuing"
        export PATH="$HOME/.opencode/bin:$PATH"
    fi
    if command -v opencode >/dev/null 2>&1; then
        agents_configure_opencode
        pass "opencode ($(opencode --version 2>/dev/null | head -1)) · bypass = permission:allow in ~/.config/opencode/opencode.json"
    fi
fi

# Hermes — OPTIONAL assistant gateway (Slack/WhatsApp/Telegram channels), not
# a coding CLI. CLI install only; the gateway onboarding is interactive by
# design and never runs in quiet mode — finish later with:
#   hermes gateway setup && hermes gateway start
if agents_selected_contains "$AGENTS_SEL" hermes; then
    if ! command -v hermes >/dev/null 2>&1; then
        curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash || \
            info "Hermes install failed — optional gateway, continuing"
        export PATH="$HOME/.local/bin:$PATH"
        command -v hermes >/dev/null 2>&1 && \
            info "Hermes gateway not wired — interactive by design. Later: hermes gateway setup && hermes gateway start"
    else
        pass "Hermes ($(hermes --version 2>/dev/null | head -1))"
    fi
    command -v hermes >/dev/null 2>&1 && \
        info "ex-OpenClaw machine? one-shot config import: hermes claw migrate"
fi

# Claude Desktop — install/upgrade/skip via brew_smart
if agents_selected_contains "$AGENTS_SEL" desktop; then
    brew_smart claude --cask
fi

# Launchers — one managed block in the shell rc (c / a / o / h per selection).
# Migrates the legacy function/alias lines; idempotent across re-runs.
for RC in "$HOME/.zshrc" "$HOME/.bashrc"; do
    [[ ! -f "$RC" ]] && continue
    grep -q "function cc " "$RC" 2>/dev/null && sed -i '' '/function cc /d' "$RC"
done
agents_write_alias_block "$AGENTS_SEL"
pass "Shell launchers (managed block from launchers.json: c, a, o, h per selection)"

# Wire Claude Desktop MCP config to the same servers Claude Code uses
# So Desktop's Chat/Cowork/Code tabs see the kun MCP fleet (shadcn, neon, github, etc.)
DESKTOP_CFG_DIR="$HOME/Library/Application Support/Claude"
DESKTOP_CFG="$DESKTOP_CFG_DIR/claude_desktop_config.json"
if [[ -d "/Applications/Claude.app" && -f "$HOME/.claude/mcp.json" ]]; then
    mkdir -p "$DESKTOP_CFG_DIR"
    if [[ ! -e "$DESKTOP_CFG" ]]; then
        ln -sf "$HOME/.claude/mcp.json" "$DESKTOP_CFG"
        pass "Claude Desktop MCP config → ~/.claude/mcp.json"
    elif [[ -L "$DESKTOP_CFG" ]]; then
        pass "Claude Desktop MCP config (already symlinked)"
    else
        info "Claude Desktop config exists — leaving in place (delete to re-link to kun)"
    fi
fi

# =============================================================================
# PHASE 6: Kun Engine
# =============================================================================
step "6" "Kun Engine — agents, skills, MCP, rules"

KUN_DIR="$HOME/kun"
if [[ -f "$KUN_DIR/.claude/scripts/setup.sh" ]]; then
    bash "$KUN_DIR/.claude/scripts/setup.sh" "$ROLE"
    pass "Kun Engine ($ROLE)"
else
    fail "Kun repo missing setup.sh"
fi

# Secrets
if [[ -n "$GIST_ID" && -f "$KUN_DIR/.claude/scripts/secrets.sh" ]]; then
    bash "$KUN_DIR/.claude/scripts/secrets.sh" "$GIST_ID"
    pass "Secrets loaded"
else
    info "Secrets skipped — run later: bash ~/kun/.claude/scripts/secrets.sh <GIST_ID>"
fi

# Vercel env pull — per-product .env from team databayt (Gist → ~/.claude/.env;
# Vercel → ~/<repo>/.env for each cloned product). Warns and continues if
# Vercel isn't logged in; the teammate can run `vercel login` later and re-run.
if [[ -f "$KUN_DIR/.claude/scripts/vercel-pull.sh" ]]; then
    bash "$KUN_DIR/.claude/scripts/vercel-pull.sh" "$REPOS_DIR" || true
fi

# Devices lane — the presence file (no phone pushes while you're at the Mac) and
# the Remote Control server the Claude app's Code tab starts sessions through.
# Idempotent; the server waits for `claude` to be signed in.
if command -v claude &>/dev/null && [[ -f "$HOME/.claude/scripts/devices.sh" ]]; then
    bash "$HOME/.claude/scripts/devices.sh" --install >/dev/null 2>&1 \
        && pass "Devices lane armed (presence + Remote Control)" \
        || info "Devices lane skipped — run later: bash ~/.claude/scripts/devices.sh --install"
fi

# =============================================================================
# PHASE 7: Hogwarts Local Dev
# =============================================================================
step "7" "Hogwarts — dependencies, database, seed"

HOGWARTS_DIR="$REPOS_DIR/hogwarts"

# Heavy local-dev setup is opt-in (--hogwarts-dev), not role-gated
if [[ "$HOGWARTS_DEV" == "1" && -d "$HOGWARTS_DIR" ]]; then
    cd "$HOGWARTS_DIR"

    # .env
    if [[ ! -f ".env" ]]; then
        if [[ -f "$HOME/.claude/.env" ]]; then
            cp "$HOME/.claude/.env" ".env"
            pass ".env from secrets"
        else
            info ".env missing — need gist ID for secrets"
        fi
    else
        pass ".env exists"
    fi

    # Dependencies
    info "Installing dependencies..."
    pnpm install 2>&1 | tail -1
    pass "pnpm install"

    # Prisma
    info "Generating Prisma client..."
    npx prisma generate 2>&1 | tail -1
    pass "Prisma client"

    # Database (only if .env has DATABASE_URL)
    if grep -q "DATABASE_URL" ".env" 2>/dev/null; then
        info "Pushing schema to database..."
        npx prisma db push --skip-generate 2>&1 | tail -3
        pass "Database schema"

        info "Seeding database..."
        pnpm db:seed 2>&1 | tail -3 || info "Seed may need manual run"
    else
        info "Database setup skipped — no DATABASE_URL"
    fi

    # Build test
    info "Testing build..."
    if pnpm build 2>&1 | tail -3; then
        pass "Build passes"
    else
        info "Build issues — run 'pnpm build' for details"
    fi

    cd "$HOME"
elif [[ "$HOGWARTS_DEV" == "1" ]]; then
    info "Hogwarts not cloned — skipped"
else
    info "Hogwarts local dev skipped (pass --hogwarts-dev to set it up)"
fi

# =============================================================================
# PHASE 8: Health Check
# =============================================================================
step "8" "Health Check"

ERRORS=0

# Tools
command -v brew &>/dev/null       && pass "brew"       || fail "brew"
command -v git &>/dev/null        && pass "git"        || fail "git"
command -v node &>/dev/null       && pass "node"       || fail "node"
command -v pnpm &>/dev/null       && pass "pnpm"       || fail "pnpm"
command -v gh &>/dev/null         && pass "gh"         || fail "gh"
command -v claude &>/dev/null     && pass "claude"     || fail "claude"
command -v agy &>/dev/null         && pass "agy (secondary)" || info "agy (secondary)"
command -v opencode &>/dev/null    && pass "opencode (tertiary)" || info "opencode (tertiary)"
command -v hermes &>/dev/null      && pass "hermes (gateway)"    || info "hermes (gateway, optional)"

# Auth
[[ -f "$HOME/.ssh/id_ed25519" ]]  && pass "SSH key"    || fail "SSH key"
gh auth status &>/dev/null 2>&1   && pass "GitHub auth" || fail "GitHub auth"

# Apps
[[ -d "/Applications/Google Chrome.app" ]] && pass "Chrome"         || info "Chrome"
[[ -d "/Applications/Claude.app" ]]        && pass "Claude Desktop" || info "Claude Desktop"

# Repos + IDEs are universal now
[[ -d "/Applications/WebStorm.app" ]]  && pass "WebStorm"       || info "WebStorm"
[[ -d "$HOME/hogwarts" ]]              && pass "hogwarts repo"   || fail "hogwarts"
[[ -d "$HOME/codebase" ]]              && pass "codebase repo"   || fail "codebase"
if [[ "$HOGWARTS_DEV" == "1" ]]; then
    [[ -f "$HOME/hogwarts/.env" ]]         && pass "hogwarts .env"   || info "hogwarts .env (need gist)"
    [[ -d "$HOME/hogwarts/node_modules" ]] && pass "hogwarts deps"   || info "hogwarts deps"
fi

[[ -d "$HOME/kun" ]]                       && pass "kun repo"        || fail "kun"
[[ -f "$HOME/.claude/CLAUDE.md" ]]         && pass "Kun CLAUDE.md"   || fail "Kun CLAUDE.md"
[[ -f "$HOME/.claude/settings.json" ]]     && pass "settings.json"   || fail "settings.json"
[[ -f "$HOME/.claude/mcp.json" ]]          && pass "mcp.json"        || fail "mcp.json"

# =============================================================================
# Done
# =============================================================================
echo ""
echo -e "${BD}════════════════════════════════════════════${NC}"
if [[ $ERRORS -eq 0 ]]; then
    echo -e "${G}${BD}macOS onboarding complete!${NC} Role: $ROLE"
else
    echo -e "${Y}${BD}Onboarding complete with $ERRORS issue(s)${NC}"
fi
echo -e "${BD}════════════════════════════════════════════${NC}"
echo ""
echo -e "${BD}Next steps:${NC}"
echo "  1. Restart terminal (or: . ~/.zshrc)"
echo "  2. Run 'claude' → log in with Anthropic account"
echo "     Launchers: 'c' = Claude Code · 'a' = Antigravity · 'o' = opencode · 'h' = Hermes gateway"
echo "  3. Open Claude Desktop → sign in"
if command -v hermes &>/dev/null; then
    echo "  •  Hermes gateway (optional): hermes gateway setup && hermes gateway start — Slack wiring: kun.databayt.org/docs/hermes"
fi
if [[ -z "$GIST_ID" ]]; then
    echo "  4. Load secrets when you have the gist ID:"
    echo "     bash ~/kun/.claude/scripts/secrets.sh <GIST_ID>"
fi
echo ""
echo -e "${BD}IDE plugins (manual install from Marketplace):${NC}"
echo "  • WebStorm: Settings → Plugins → search 'Claude Code' → Install"
echo "  • VS Code: Extensions → search 'Claude Code' → Install"
if [[ "$HOGWARTS_DEV" == "1" ]]; then
    echo ""
    echo -e "${BD}Run hogwarts:${NC}"
    echo "  cd ~/hogwarts && pnpm dev"
    echo "  http://localhost:3000"
    echo "  Admin: admin@kingfahad.edu / 1234"
fi

echo ""
echo -e "${BD}Mobile (Claude on iPhone/Android):${NC}"
echo "  iOS:     https://apps.apple.com/app/claude-by-anthropic/id6473753684"
echo "  Android: https://play.google.com/store/apps/details?id=com.anthropic.claude"
echo "  Sign in with the same Anthropic account → same projects everywhere"

echo ""
echo -e "${D}Re-run: bash ~/kun/.claude/scripts/onboarding-mac.sh $ROLE${NC}"
