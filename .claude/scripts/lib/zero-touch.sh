#!/bin/bash
# =============================================================================
# zero-touch.sh — shared helpers for the one-liner installers (kun#247)
# =============================================================================
# Sourced by installer.sh and onboarding-mac.sh (and, later, the Linux installer).
# The contract: a fresh computer reaches a working agent with THREE human touches —
#   1. paste the one-liner   2. the computer password, once   3. approve the GitHub
#   device code in the browser (the page also offers sign-up). Claude sign-in is an
#   optional item in the Kun app, not an installer touch.
# Every helper that can make a person act calls zt_prompt, so a test run can read
# the count back (zt_prompt_report) and check that it is 4.
#
# Bash 3.2 safe (stock macOS). Nothing here exits the caller: helpers return a
# status and the caller decides. OS-specific helpers guard themselves with uname.
# =============================================================================

# ── Prompt counter ──────────────────────────────────────────────
# A file, not a variable: the backend runs as a child process and must add to the
# same tally. ZT_PROMPT_FILE is exported so children inherit it.
zt_init() {
    if [[ -z "${ZT_PROMPT_FILE:-}" || ! -f "${ZT_PROMPT_FILE:-}" ]]; then
        ZT_PROMPT_FILE=$(mktemp "${TMPDIR:-/tmp}/kun-prompts.XXXXXX") || return 1
        export ZT_PROMPT_FILE
        ZT_PROMPT_OWNER=$$
    fi
}

# zt_prompt <label> — record that the person was asked to do something.
zt_prompt() {
    zt_init || return 0
    printf '%s\n' "$1" >> "$ZT_PROMPT_FILE"
}

zt_prompt_count() {
    [[ -n "${ZT_PROMPT_FILE:-}" && -f "$ZT_PROMPT_FILE" ]] || { echo 0; return; }
    wc -l < "$ZT_PROMPT_FILE" | tr -d ' '
}

# Prints "Prompts shown: N (a, b, c)" — the line a test run greps for.
zt_prompt_report() {
    local n labels
    n=$(zt_prompt_count)
    labels=""
    if [[ "$n" != "0" ]]; then
        labels=$(paste -sd, "$ZT_PROMPT_FILE" | sed 's/,/, /g')
    fi
    echo "Prompts shown: $n${labels:+ ($labels)}"
}

zt_prompt_cleanup() {
    if [[ -n "${ZT_PROMPT_OWNER:-}" && "${ZT_PROMPT_OWNER}" == "$$" && -n "${ZT_PROMPT_FILE:-}" ]]; then
        rm -f "$ZT_PROMPT_FILE"
    fi
}

# ── Password once: sudo with a keep-alive ───────────────────────
ZT_SUDO_PID=""

# zt_sudo_start — prompt for the password once (plain terminal prompt) and keep the
# credential warm until the caller exits. Returns 1 when sudo is unavailable; the
# caller carries on (brew etc. will ask for themselves if they must).
zt_sudo_start() {
    [[ "$(id -u)" == "0" ]] && return 0
    command -v sudo >/dev/null 2>&1 || return 1
    if ! sudo -n true 2>/dev/null; then
        zt_prompt "password"
        echo "Enter your computer password once — it lets the setup install tools without asking again."
        if [[ -r /dev/tty ]] && ( : </dev/tty ) 2>/dev/null; then
            # shellcheck disable=SC2024
            sudo -v </dev/tty || return 1
        else
            sudo -v || return 1
        fi
    fi
    local parent=$$
    ( while true; do sudo -n true; sleep 50; kill -0 "$parent" 2>/dev/null || exit; done ) >/dev/null 2>&1 &
    ZT_SUDO_PID=$!
    return 0
}

zt_sudo_stop() {
    if [[ -n "$ZT_SUDO_PID" ]]; then
        kill "$ZT_SUDO_PID" 2>/dev/null || true
        ZT_SUDO_PID=""
    fi
}

# ── Command Line Tools without the system dialog (macOS) ────────
# The Homebrew trick: the "installondemand" marker makes softwareupdate list the
# CLT package; we install it by label. Falls back to the old dialog only if that
# fails, and then waits by polling — never a `read`.
zt_clt_ensure() {
    [[ "$(uname)" == "Darwin" ]] || return 0
    xcode-select -p >/dev/null 2>&1 && return 0
    local flag="/tmp/.com.apple.dt.CommandLineTools.installondemand.in-progress" label i
    echo "Installing the developer tools (Command Line Tools)..."
    touch "$flag" 2>/dev/null || true
    label=$(softwareupdate -l 2>/dev/null \
        | grep -B1 -E 'Command Line Tools' \
        | awk -F'*' '/^ *\*/ {print $2}' \
        | sed -e 's/^ *Label: //' -e 's/^ *//' \
        | sort -V | tail -n1)
    if [[ -n "$label" ]]; then
        sudo softwareupdate -i "$label" --verbose || true
    fi
    rm -f "$flag"
    xcode-select -p >/dev/null 2>&1 && return 0

    # Fallback: the system dialog. The person clicks Install; we poll for the result.
    echo "Falling back to the system installer — click Install in the dialog that opened."
    zt_prompt "clt-dialog"
    xcode-select --install >/dev/null 2>&1 || true
    for (( i = 0; i < 300; i++ )); do
        xcode-select -p >/dev/null 2>&1 && return 0
        sleep 3
    done
    return 1
}

# ── GitHub: org invite auto-accept ──────────────────────────────
# Never blocks. Returns 0 when the account is an active member, 1 otherwise.
# Prints one line saying what happened.
zt_org_state() {
    gh api "/user/memberships/orgs/${1:-databayt}" --jq .state 2>/dev/null || true
}

zt_org_accept() {
    local org="${1:-databayt}" state
    state=$(zt_org_state "$org")
    if [[ "$state" == "active" ]]; then
        echo "  ✓ $org membership active"
        return 0
    fi
    # Pending invite (or no state yet): try to accept it with the token we have.
    if gh api -X PATCH "/user/memberships/orgs/$org" -f state=active >/dev/null 2>&1; then
        echo "  ✓ $org invite accepted"
        return 0
    fi
    state=$(zt_org_state "$org")
    case "$state" in
        active)
            echo "  ✓ $org membership active"
            return 0 ;;
        pending)
            # The token cannot accept for us (scope): one extra touch, logged.
            zt_prompt "org-invite"
            echo "  · Accept the $org invite in the page that just opened."
            open "https://github.com/orgs/$org/invitations" >/dev/null 2>&1 \
                || xdg-open "https://github.com/orgs/$org/invitations" >/dev/null 2>&1 || true
            return 1 ;;
        *)
            echo "  · Ask Abdout for a databayt invite"
            return 1 ;;
    esac
}

# ── Claude status (read-only) ───────────────────────────────────
zt_claude_logged_in() {
    command -v claude >/dev/null 2>&1 || return 1
    claude auth status --json 2>/dev/null | grep -Eq '"loggedIn"[[:space:]]*:[[:space:]]*true'
}

# Claude sign-in is NOT a touch of the installer: a fresh person may have no Claude
# account yet. The Kun app offers it as an optional Setup item (anthropic.login).

# ── Machine profile → the Kun app's settings file ───────────────
# Mirrors setup.ps1 -Machine: machines/<login>.json (fallback departments/team.json)
# → <KUN_HOME or ~/.kun>/machine/settings.json with login, person, department, driver.
# Same path the Machine app reads (machine/src/components/pack/rust.rs machine_dir).
# GitHub login -> machine profile login: machines/<login>.json, else the profile whose
# "github" field matches (case-insensitive). Prints the login to use.
zt_machine_login() {
    local gh kun_home="${2:-$HOME/kun}" f
    gh=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')
    if [[ -f "$kun_home/machines/$gh.json" ]]; then printf '%s\n' "$gh"; return 0; fi
    for f in "$kun_home"/machines/*.json; do
        [[ -f "$f" ]] || continue
        if [[ "$(jq -r '.github // "" | ascii_downcase' "$f" 2>/dev/null)" == "$gh" ]]; then
            basename "$f" .json; return 0
        fi
    done
    printf '%s\n' "$gh"
}

zt_profile_write() {
    local login="$1" kun_home="${2:-$HOME/kun}" profile
    profile="$kun_home/machines/$login.json"
    if [[ ! -f "$profile" ]]; then
        echo "  · No machine profile for $login — the Kun app will ask who you are."
        return 0
    fi
    local dest="${KUN_HOME:-$HOME/.kun}/machine"
    mkdir -p "$dest" || return 1
    if command -v python3 >/dev/null 2>&1; then
        python3 - "$login" "$kun_home" "$dest/settings.json" <<'PY'
import json, os, sys
login, kun, out = sys.argv[1:4]
def rd(p):
    with open(p, encoding="utf-8") as f:
        return json.load(f)
prof = rd(os.path.join(kun, "machines", login + ".json"))
name = prof.get("name") or prof.get("person")
depts = prof.get("departments") or []
dept = prof.get("department") or (depts[0] if depts else None)
drv = prof.get("driver")
team_p = os.path.join(kun, "departments", "team.json")
if (not name or not dept) and os.path.exists(team_p):
    for p in rd(team_p).get("people", []):
        if p.get("login") == login:
            name = name or p.get("name")
            if not dept and p.get("departments"):
                dept = p["departments"][0]
            break
if not name or not dept:
    sys.exit(3)
pack = os.path.join(kun, "departments", dept, "pack.json")
if not drv and os.path.exists(pack):
    drv = rd(pack).get("defaultDriver")
if drv not in ("claude", "codex", "opencode"):
    drv = "claude"
settings = {}
if os.path.exists(out):
    try:
        settings = rd(out)
    except Exception:
        settings = {}
settings.update({"login": login, "person": name, "department": dept, "driver": drv})
with open(out, "w", encoding="utf-8") as f:
    json.dump(settings, f, indent=2, ensure_ascii=False)
print("  ✓ Kun app profile: %s / %s / %s" % (name, dept, drv))
PY
        local rc=$?
        if [[ $rc -eq 3 ]]; then
            echo "  · Profile for $login has no name/department — the Kun app will ask."
            return 0
        fi
        return $rc
    fi
    echo "  · python3 not found — skipped writing the Kun app profile." >&2
    return 1
}

# ── App-first additions (kun#254) ───────────────────────────────
# The one-liner opens the Kun app; the app runs the bootstrap scripts and reads the
# contract lines below (bootstrap/CONTRACT.md §4). Additive: nothing above changes.

# zt_has_gui — 0 when a person can see an app open: a macOS Aqua session that is not
# an SSH login, or a Linux desktop (X11/Wayland). Windows has its own installer.
zt_has_gui() {
    case "$(uname -s)" in
        Darwin)
            [[ -z "${SSH_CONNECTION:-}${SSH_TTY:-}" ]] || return 1
            [[ "$(launchctl managername 2>/dev/null)" == "Aqua" ]] ;;
        Linux)
            [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]] ;;
        *) return 1 ;;
    esac
}

# Contract emitters — one line each, stdout.
zt_progress()  { printf 'PROGRESS:%s:%s\n' "$1" "$2"; }
zt_step_ok()   { printf 'STEP_OK:%s\n' "$1"; }
zt_step_fail() { printf 'STEP_FAIL:%s:%s\n' "$1" "$2"; }
# zt_touch <label> — a prompt the person saw: counted like zt_prompt, and announced.
zt_touch()     { zt_prompt "$1"; printf 'TOUCH:%s\n' "$1"; }

# zt_app_installs — true when the released Kun app can run the install itself (it has the Install screen,
# machine#39). Older releases would open on a computer they can't set up, so the one-liner stays in the
# terminal for them. Switches on by itself the day a release >= KUN_APP_FIRST_MIN is published.
KUN_APP_FIRST_MIN="${KUN_APP_FIRST_MIN:-0.4.0}"
zt_app_installs() {
    local v
    v=$(curl -fsSL --max-time 10 https://github.com/databayt/machine/releases/latest/download/latest.json 2>/dev/null \
        | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([0-9][0-9.]*\)".*/\1/p' | head -1)
    if [[ -z "$v" ]]; then
        echo "The Kun app release can't install yet (its release feed is unreachable) — using the terminal installer."
        return 1
    fi
    if [[ "$(printf '%s\n%s\n' "$KUN_APP_FIRST_MIN" "$v" | sort -t. -k1,1n -k2,2n -k3,3n | head -1)" != "$KUN_APP_FIRST_MIN" ]]; then
        echo "The Kun app release can't install yet (v$v is older than v$KUN_APP_FIRST_MIN) — using the terminal installer."
        return 1
    fi
    return 0
}
