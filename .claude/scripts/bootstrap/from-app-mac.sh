#!/bin/bash
# =============================================================================
# from-app-mac.sh — the single user-level entry the Kun app runs (kun#254)
# =============================================================================
# /bin/bash <dir>/bootstrap/from-app-mac.sh        (as the user, stdin /dev/null, after
# privileged-mac.sh). Layout under <dir> (CONTRACT.md §2) — paths are relative to this file:
#   bootstrap/from-app-mac.sh   onboarding-mac.sh   lib/zero-touch.sh   lib/agents.sh
# Steps: onboarding-mac.sh --bootstrap --quiet --from-app (CLT check, Homebrew, git, gh,
# node, pnpm, GitHub device login, Claude Code CLI) -> databayt org auto-accept -> clone kun
# if missing (https) -> Kun app profile -> DONE | FAILED:<message>.
# Never asks, never reads stdin, never opens a browser, never uses sudo.
# Flag: --dry-run prints the contract lines it would emit and executes nothing.
# =============================================================================

set -u
exec </dev/null

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPTS="$(cd "$HERE/.." && pwd)"
DRY_RUN=0
for a in "$@"; do [[ "$a" == "--dry-run" ]] && DRY_RUN=1; done

export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export GIT_TERMINAL_PROMPT=0

fail() { echo "FAILED:$1"; exit 1; }

[[ "$(uname)" == "Darwin" ]] || fail "from-app-mac.sh is for macOS"
for f in onboarding-mac.sh lib/zero-touch.sh lib/agents.sh; do
    [[ -f "$SCRIPTS/$f" ]] || fail "missing $f next to the bootstrap folder"
done

if [[ "$DRY_RUN" == "1" ]]; then
    echo "# dry run — nothing is executed; these are the lines a real run would print"
    bash "$SCRIPTS/onboarding-mac.sh" engineer --bootstrap --quiet --from-app --dry-run || true
    echo "ORG:<active|pending|none>"
    echo "PROGRESS:kun:The kun repository"
    echo "STEP_OK:repo.kun   # or already present; STEP_FAIL:repo.kun:<message> -> FAILED"
    echo "STEP_OK:profile    # settings.json for the Kun app, only when a machine profile exists"
    echo "DONE"
    exit 0
fi

# shellcheck disable=SC1091
. "$SCRIPTS/lib/zero-touch.sh"
zt_init
trap 'zt_prompt_cleanup' EXIT

# 1. The user-level bootstrap. Its own STEP_/PROGRESS/GH_ lines pass straight through.
bash "$SCRIPTS/onboarding-mac.sh" engineer --bootstrap --quiet --from-app </dev/null
rc=$?
[[ "$rc" -eq 0 ]] || fail "bootstrap stopped with exit $rc (the STEP_FAIL lines above say where; re-run — it resumes)"

# 2. databayt org: accept a pending invite with the token we hold. Never opens a browser:
#    a pending invite is reported and the app shows its page.
state=""
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    state=$(zt_org_state databayt)
    if [[ "$state" != "active" ]]; then
        gh api -X PATCH /user/memberships/orgs/databayt -f state=active >/dev/null 2>&1 || true
        state=$(zt_org_state databayt)
    fi
fi
case "$state" in
    active)  echo "ORG:active" ;;
    pending) echo "ORG:pending" ;;
    *)       echo "ORG:none" ;;
esac

# 3. kun clone (public repo, plain https; the gh credential helper is set up).
echo "PROGRESS:kun:The kun repository"
if [[ -d "$HOME/kun" && ! -d "$HOME/kun/.git" ]]; then
    # A half-made ~/kun (no .git): move it aside, never clone into or over it.
    aside="$HOME/kun.partial-$(date +%Y%m%d-%H%M%S)"
    mv "$HOME/kun" "$aside" && echo "# moved the incomplete ~/kun to $aside"
fi
if [[ -d "$HOME/kun/.git" ]]; then
    zt_step_ok "repo.kun"
elif clone_err=$(git clone https://github.com/databayt/kun.git "$HOME/kun" 2>&1 </dev/null); then
    zt_step_ok "repo.kun"
else
    zt_step_fail "repo.kun" "$(printf '%s' "$clone_err" | tail -n1)"
    fail "could not clone databayt/kun (is github.com reachable?)"
fi

# 4. Profile for the Kun app (machines/<login>.json -> ~/.kun/machine/settings.json).
login=$(gh api user --jq .login 2>/dev/null || true)
if [[ -n "$login" ]] && zt_profile_write "$login" "$HOME/kun" </dev/null; then
    zt_step_ok "profile"
else
    zt_step_fail "profile" "no machine profile written — the Kun app will ask who you are"
fi

echo "DONE"
exit 0
