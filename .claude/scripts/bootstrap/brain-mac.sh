#!/bin/bash
# =============================================================================
# brain-mac.sh — the brain, first (kun#254, machine#41)
# =============================================================================
# /bin/bash <dir>/bootstrap/brain-mac.sh <pick> [--dry-run]     (as the user, stdin /dev/null,
# in parallel with privileged-mac.sh). <pick> is the answer to "Which AI do you use?":
#   codex (ChatGPT) | claude | agy (Gemini) | none
# 1. opencode, always, by its native installer (no brew, no node, no account) -> proven on its
#    free model -> BRAIN_READY:opencode
# 2. the pick, installed natively (Claude Code claude.ai/install.sh, the Codex release binary,
#    the Antigravity installer) and signed in WITHOUT a browser: the script prints
#    AUTH:<task>:<url>:<code>, the Kun app opens that task page, and this script polls the CLI's
#    own status every 3 s for up to 15 min -> BRAIN_READY:<driver> | STEP_FAIL:brain.<driver>:<why>
# Contract: bootstrap/CONTRACT.md §3.0 and §4. No sudo, never reads stdin, no brew, no node.
# Exit 0 whenever opencode is ready (a failed pick is a STEP_FAIL line, not a failed run).
# =============================================================================

set -u
exec </dev/null

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PICK=""
DRY_RUN=0
for a in "$@"; do
    case "$a" in
        --dry-run) DRY_RUN=1 ;;
        *) [[ -z "$PICK" ]] && PICK="$a" ;;
    esac
done
PICK=$(printf '%s' "${PICK:-none}" | tr '[:upper:]' '[:lower:]')

fail_all() { echo "FAILED:$1"; exit 1; }
[[ "$(uname -s)" == "Darwin" ]] || fail_all "brain-mac.sh is for macOS"
case "$PICK" in
    codex|claude|agy|none) ;;
    *) fail_all "usage: brain-mac.sh <codex|claude|agy|none> [--dry-run]" ;;
esac

LOGIN_TIMEOUT_S="${KUN_BRAIN_LOGIN_TIMEOUT:-900}"     # 15 min
export PATH="$HOME/.opencode/bin:$HOME/.local/bin:$PATH"
export BROWSER=true GH_BROWSER=true NONINTERACTIVE=1  # nothing here ever opens a browser

# Contract helpers. TOUCH is counted through lib/zero-touch.sh when it is next to us.
if [[ -f "$HERE/../lib/zero-touch.sh" ]]; then
    # shellcheck disable=SC1091
    . "$HERE/../lib/zero-touch.sh"
    zt_init
else
    zt_touch() { printf 'TOUCH:%s\n' "$1"; }
    zt_prompt_cleanup() { :; }
fi
progress() { printf 'PROGRESS:brain:%s\n' "$1"; }

WORK=$(mktemp -d "${TMPDIR:-/tmp}/kun-brain.XXXXXX") || fail_all "no temp folder"
BG_PID=""
cleanup() {
    [[ -n "$BG_PID" ]] && kill "$BG_PID" 2>/dev/null
    rm -rf "$WORK"
    zt_prompt_cleanup
}
trap cleanup EXIT

# run_hb <label> <log> <cmd...> — run in the background; PROGRESS heartbeat every 30 s; returns its status.
run_hb() {
    local label="$1" log="$2" pid n=0; shift 2
    "$@" >"$log" 2>&1 </dev/null &
    pid=$!
    while kill -0 "$pid" 2>/dev/null; do
        sleep 1; n=$((n + 1))
        [[ $((n % 30)) -eq 0 ]] && progress "$label"
    done
    wait "$pid"
}

# run_capped <secs> <log> <cmd...> — portable timeout (macOS has none); 124 when the cap hit.
run_capped() {
    local secs="$1" log="$2" pid n=0; shift 2
    "$@" >"$log" 2>&1 </dev/null &
    pid=$!
    while kill -0 "$pid" 2>/dev/null; do
        if [[ "$n" -ge "$secs" ]]; then
            kill "$pid" 2>/dev/null; sleep 1; kill -9 "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
            return 124
        fi
        sleep 1; n=$((n + 1))
    done
    wait "$pid"
}

# Terminal escapes out (colours, and the OSC-8 hyperlinks claude prints around its URL).
strip_ansi() { sed -e $'s/\x1b\\[[0-9;?]*[A-Za-z]//g' -e $'s/\x1b\\][^\x07]*\x07/ /g' "$@" | tr -d '\r\007'; }
first_url() { strip_ansi "$1" 2>/dev/null | grep -oE 'https://[^[:space:]"<>]+' | head -1; }

# fetch_run <label> <url> [args...] — download an installer script to a file and run it with stdin
# closed (`curl | bash` would let the script read ours), with heartbeats.
fetch_run() {
    local label="$1" url="$2" f="$WORK/inst.$RANDOM.sh"; shift 2
    progress "$label"
    curl -fsSL --retry 2 --max-time 120 "$url" -o "$f" || return 1
    run_hb "$label" "$WORK/inst.log" bash "$f" "$@"
}

# ── 1. opencode, always ─────────────────────────────────────────
brain_opencode() {
    progress "opencode"
    if ! command -v opencode >/dev/null 2>&1; then
        local _t
        for _t in 1 2; do
            fetch_run "opencode" "https://opencode.ai/install" && break
            sleep 3
        done
    fi
    if ! command -v opencode >/dev/null 2>&1; then
        echo "STEP_FAIL:brain.opencode:the opencode installer left no opencode ($(tail -n1 "$WORK/inst.log" 2>/dev/null | strip_ansi | cut -c1-120))"
        return 1
    fi
    progress "opencode — checking it answers"
    local _a out=""
    for _a in 1 2; do
        run_capped 60 "$WORK/oc.out" opencode run -m opencode/deepseek-v4.1-flash-free "Reply with exactly: ok"
        out=$(strip_ansi "$WORK/oc.out" 2>/dev/null)
        if printf '%s' "$out" | grep -qiE '(^|[^[:alnum:]])ok([^[:alnum:]]|$)'; then
            echo "BRAIN_READY:opencode"
            return 0
        fi
    done
    echo "STEP_FAIL:brain.opencode:opencode did not answer on its free model ($(printf '%s' "$out" | grep -v '^[[:space:]]*$' | tail -n1 | cut -c1-120))"
    return 1
}

# ── 2. the pick ─────────────────────────────────────────────────
# await_login <driver> <login-pid> <status-fn> — poll every 3 s up to the timeout.
await_login() {
    local driver="$1" pid="$2" status_fn="$3" n=0 max=$((LOGIN_TIMEOUT_S / 3))
    while [[ "$n" -lt "$max" ]]; do
        if "$status_fn"; then
            [[ -n "$pid" ]] && kill "$pid" 2>/dev/null
            echo "BRAIN_READY:$driver"
            return 0
        fi
        sleep 3; n=$((n + 1))
        [[ $((n % 10)) -eq 0 ]] && progress "$driver — waiting for you to sign in"
    done
    [[ -n "$pid" ]] && kill "$pid" 2>/dev/null
    echo "STEP_FAIL:brain.$driver:timed out"
    return 1
}

claude_signed_in() { claude auth status --json 2>/dev/null | grep -Eq '"loggedIn"[[:space:]]*:[[:space:]]*true'; }
codex_signed_in()  { codex login status 2>&1 | grep -qi 'logged in'; }

brain_claude() {
    progress "Claude Code"
    if ! command -v claude >/dev/null 2>&1; then
        fetch_run "Claude Code" "https://claude.ai/install.sh" || true
    fi
    command -v claude >/dev/null 2>&1 || { echo "STEP_FAIL:brain.claude:the Claude Code installer left no claude"; return 1; }
    if claude_signed_in; then echo "BRAIN_READY:claude"; return 0; fi
    progress "Claude Code — sign-in"
    claude auth login </dev/null >"$WORK/claude.login" 2>&1 &
    BG_PID=$!
    local n url=""
    for (( n = 0; n < 60; n++ )); do
        url=$(first_url "$WORK/claude.login")
        [[ -n "$url" ]] && break
        kill -0 "$BG_PID" 2>/dev/null || break
        sleep 1
    done
    [[ -n "$url" ]] || { echo "STEP_FAIL:brain.claude:claude auth login printed no sign-in link"; return 1; }
    zt_touch "claude-login"
    echo "AUTH:claude-login:$url:"
    await_login claude "$BG_PID" claude_signed_in
}

brain_codex() {
    progress "Codex"
    if ! command -v codex >/dev/null 2>&1; then
        local target
        case "$(uname -m)" in
            arm64) target="aarch64-apple-darwin" ;;
            x86_64) target="x86_64-apple-darwin" ;;
            *) echo "STEP_FAIL:brain.codex:no Codex build for $(uname -m)"; return 1 ;;
        esac
        mkdir -p "$HOME/.local/bin" "$WORK/codex"
        progress "Codex — downloading"
        if run_hb "Codex — downloading" "$WORK/codex.dl" curl -fL --retry 2 -o "$WORK/codex.tgz" \
               "https://github.com/openai/codex/releases/latest/download/codex-$target.tar.gz" \
           && tar -xzf "$WORK/codex.tgz" -C "$WORK/codex" \
           && [[ -f "$WORK/codex/codex-$target" ]]; then
            mv -f "$WORK/codex/codex-$target" "$HOME/.local/bin/codex" && chmod 755 "$HOME/.local/bin/codex"
            xattr -d com.apple.quarantine "$HOME/.local/bin/codex" 2>/dev/null || true
        fi
    fi
    command -v codex >/dev/null 2>&1 || { echo "STEP_FAIL:brain.codex:the Codex download failed (github.com/openai/codex releases)"; return 1; }
    if codex_signed_in; then echo "BRAIN_READY:codex"; return 0; fi
    progress "Codex — sign-in"
    codex login --device-auth </dev/null >"$WORK/codex.login" 2>&1 &
    BG_PID=$!
    local n url="" code="" clean
    for (( n = 0; n < 60; n++ )); do
        clean=$(strip_ansi "$WORK/codex.login" 2>/dev/null)
        url=$(printf '%s\n' "$clean" | grep -oE 'https://[^[:space:]"<>]+' | head -1)
        # the code sits on the line after "one-time code"
        code=$(printf '%s\n' "$clean" | awk '/one-time code/ {f=1; next} f && NF {print $1; exit}')
        [[ -n "$url" && -n "$code" ]] && break
        kill -0 "$BG_PID" 2>/dev/null || break
        sleep 1
    done
    if [[ -z "$url" || -z "$code" ]]; then echo "STEP_FAIL:brain.codex:codex login --device-auth printed no link or code"; return 1; fi
    zt_touch "codex-device"
    echo "AUTH:codex-device:$url:$code"
    await_login codex "$BG_PID" codex_signed_in
}

brain_agy() {
    progress "Antigravity"
    if ! command -v agy >/dev/null 2>&1; then
        fetch_run "Antigravity" "https://antigravity.google/cli/install.sh" || true
    fi
    command -v agy >/dev/null 2>&1 || { echo "STEP_FAIL:brain.agy:the Antigravity installer left no agy"; return 1; }
    # agy has no headless sign-in command (agy --help lists none): the app finishes it.
    echo "STEP_FAIL:brain.agy:needs sign-in in the app"
    return 0
}

if [[ "$DRY_RUN" == "1" ]]; then
    echo "# dry run — nothing is executed; these are the lines a real run would print (pick: $PICK)"
    echo "PROGRESS:brain:opencode"
    echo "# curl -fsSL https://opencode.ai/install -> ~/.opencode/bin/opencode (native installer, no brew, no node)"
    echo "# opencode run -m opencode/deepseek-v4.1-flash-free \"Reply with exactly: ok\"   (60 s cap)"
    echo "BRAIN_READY:opencode"
    case "$PICK" in
        claude)
            echo "PROGRESS:brain:Claude Code"
            echo "# curl -fsSL https://claude.ai/install.sh | bash"
            echo "# BROWSER=true claude auth login   (stdin /dev/null; URL captured from its output)"
            echo "TOUCH:claude-login"
            echo "AUTH:claude-login:<url>:"
            echo "# poll: claude auth status --json (loggedIn) every 3 s, up to 15 min"
            echo "BRAIN_READY:claude   # or STEP_FAIL:brain.claude:timed out" ;;
        codex)
            echo "PROGRESS:brain:Codex"
            echo "# github.com/openai/codex/releases/latest/download/codex-<aarch64|x86_64>-apple-darwin.tar.gz -> ~/.local/bin/codex"
            echo "# BROWSER=true codex login --device-auth   (stdin /dev/null; URL + one-time code captured)"
            echo "TOUCH:codex-device"
            echo "AUTH:codex-device:https://auth.openai.com/codex/device:XXXX-XXXXX"
            echo "# poll: codex login status every 3 s, up to 15 min"
            echo "BRAIN_READY:codex   # or STEP_FAIL:brain.codex:timed out" ;;
        agy)
            echo "PROGRESS:brain:Antigravity"
            echo "# curl -fsSL https://antigravity.google/cli/install.sh | bash"
            echo "STEP_FAIL:brain.agy:needs sign-in in the app   # agy has no headless sign-in" ;;
        none) echo "# none: opencode only" ;;
    esac
    echo "DONE"
    exit 0
fi

brain_opencode || fail_all "opencode did not become ready"
case "$PICK" in
    claude) brain_claude || true ;;
    codex)  brain_codex  || true ;;
    agy)    brain_agy    || true ;;
esac
echo "DONE"
exit 0
