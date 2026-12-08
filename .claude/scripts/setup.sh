#!/bin/bash
# Kun Engine Setup — install, update, and verify Claude Code config
# Usage: cd ~/kun && bash .claude/scripts/setup.sh <role> [--quiet]
# Roles: engineer, business, content, ops
# The role persists to ~/.claude/.kun-role, so refresh runs (and the daily
# maintain heartbeat) can omit it: bash .claude/scripts/setup.sh --quiet

set -e

QUIET=0
ROLE=""
UNINSTALL=0
for arg in "$@"; do
    case "$arg" in
        --quiet) QUIET=1 ;;
        --uninstall) UNINSTALL=1 ;;
        --*) echo "Unknown flag: $arg" >&2; exit 1 ;;
        *) [ -z "$ROLE" ] && ROLE="$arg" ;;
    esac
done

KUN_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
CLAUDE_DIR="$HOME/.claude"
MODE="install"

# Colors
R='\033[0;31m' G='\033[0;32m' Y='\033[1;33m' B='\033[0;34m' D='\033[2m' NC='\033[0m'
pass() { [ "$QUIET" = 1 ] || echo -e "  ${G}✓${NC} $1"; }
fail() { echo -e "  ${R}✗${NC} $1"; ERRORS=$((ERRORS + 1)); }
info() { [ "$QUIET" = 1 ] || echo -e "  ${D}·${NC} $1"; }
say()  { [ "$QUIET" = 1 ] || echo -e "$1"; }

# ── Uninstall — remove exactly what the manifest lists, nothing else ──
# Runs before any install work. Skills, agents, workflows and rules the engine shipped are
# removed from ~/.claude, then the manifest. Personal items, settings.json, hooks, scripts,
# bin, memory and .env are deliberately left.
if [ "$UNINSTALL" = 1 ]; then
    MANIFEST="$CLAUDE_DIR/.kun-manifest.json"
    if [ ! -f "$MANIFEST" ]; then
        echo "Nothing to uninstall — no $MANIFEST (the engine was not installed by setup.sh here)."
        exit 0
    fi
    UN_OUT=$(python3 - "$CLAUDE_DIR" "$MANIFEST" <<'PYEOF'
import json, os, re, shutil, sys

claude, manifest_path = sys.argv[1], sys.argv[2]
try:
    with open(manifest_path) as f:
        m = json.load(f)
except Exception:
    print("ERR unreadable manifest")
    sys.exit(0)

targets = {"skills": True, "agents": False, "workflows": False, "rules": False}
safe = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9._-]*$")
removed = []
for key, is_dir in targets.items():
    for name in m.get(key, []) or []:
        if not isinstance(name, str) or not safe.match(name):
            continue
        target = os.path.join(claude, key, name)
        if is_dir and os.path.isdir(target) and not os.path.islink(target):
            shutil.rmtree(target)
            removed.append(f"{key}/{name}")
        elif not is_dir and os.path.isfile(target):
            os.remove(target)
            removed.append(f"{key}/{name}")
os.remove(manifest_path)
print(len(removed))
for r in removed:
    print(r)
PYEOF
    ) || UN_OUT="ERR python failed"
    case "$UN_OUT" in
        ERR*) echo -e "${R}Uninstall stopped:${NC} ${UN_OUT#ERR }" >&2; exit 1 ;;
    esac
    UN_COUNT=$(echo "$UN_OUT" | head -1)
    echo -e "${B}Kun Engine uninstall${NC} — removed ${UN_COUNT:-0} engine item(s) from $CLAUDE_DIR and the manifest"
    echo "$UN_OUT" | tail -n +2 | while read -r item; do if [ -n "$item" ]; then echo "  - $item"; fi; done
    echo "Left in place: personal skills/agents/rules, settings.json, hooks, scripts, bin, memory, CLAUDE.md, .env, MCP registrations."
    exit 0
fi

# ── Role validation ──────────────────────────────────────────────
# Fall back to the persisted role so unattended refreshes need no args.
if [[ -z "$ROLE" && -f "$CLAUDE_DIR/.kun-role" ]]; then
    ROLE="$(tr -d '[:space:]' < "$CLAUDE_DIR/.kun-role")"
fi

# Minimal interaction: role is a label only (every machine gets the full
# config), so a bare `setup.sh` just works — default to engineer.
if [[ -z "$ROLE" ]]; then
    ROLE="engineer"
    say "${D}No role given — defaulting to engineer (role is a label; config is universal)${NC}"
fi

if [[ "$ROLE" != "engineer" && "$ROLE" != "business" && "$ROLE" != "content" && "$ROLE" != "ops" ]]; then
    echo -e "${R}Invalid role: $ROLE${NC}"
    echo "Valid: engineer, business, content, ops"
    exit 1
fi

[ -d "$CLAUDE_DIR/agents" ] && MODE="update"

say "${B}Kun Engine Setup${NC} — ${G}$ROLE${NC} ($MODE)"
say ""

# ── Common config (all roles) ───────────────────────────────────
say "${B}Common config${NC}"

mkdir -p "$CLAUDE_DIR"/{agents,commands,rules,memory,scripts,skills,hooks}
echo "$ROLE" > "$CLAUDE_DIR/.kun-role"
info "directories"

# User-global CLAUDE.md — install from the TEMPLATE only if missing. Never
# clobber: ~/.claude/CLAUDE.md is the teammate's personal global config
# (Component Hierarchy, imports, machine quirks); the kun PROJECT CLAUDE.md
# loads separately inside the repo and must not overwrite it.
if [ ! -f "$CLAUDE_DIR/CLAUDE.md" ]; then
    if [ -f "$KUN_DIR/.claude/templates/user-CLAUDE.md" ]; then
        cp "$KUN_DIR/.claude/templates/user-CLAUDE.md" "$CLAUDE_DIR/CLAUDE.md"
        info "CLAUDE.md (installed from template)"
    else
        cp "$KUN_DIR/.claude/CLAUDE.md" "$CLAUDE_DIR/CLAUDE.md"
        info "CLAUDE.md (template missing — used project copy)"
    fi
else
    info "CLAUDE.md (existing — left untouched)"
fi

cp "$KUN_DIR/.claude/agents/"*.md "$CLAUDE_DIR/agents/" 2>/dev/null || true
AGENT_COUNT=$(ls "$CLAUDE_DIR/agents/"*.md 2>/dev/null | wc -l | tr -d ' ')
info "agents ($AGENT_COUNT)"

# Cross-repo rules ship from rules-global/ ONLY — they land in ~/.claude/rules
# (loaded once, everywhere). Project rules (.claude/rules/) stay repo-side and are
# NOT installed user-level: that duplicated them into every kun session (token tax).
if [ -d "$KUN_DIR/.claude/rules-global" ]; then
    cp "$KUN_DIR/.claude/rules-global/"*.md "$CLAUDE_DIR/rules/" 2>/dev/null || true
fi
RULE_COUNT=$(ls "$CLAUDE_DIR/rules/"*.md 2>/dev/null | wc -l | tr -d ' ')
info "rules ($RULE_COUNT)"

cp "$KUN_DIR/.claude/memory/"*.json "$CLAUDE_DIR/memory/" 2>/dev/null || true
info "memory"

# atomic_copy SRC… DESTDIR — replace each file by rename, never in place. Bash reads a script
# as it runs, so a plain `cp` over a running loop hands it new bytes at an old offset: a
# 70-minute sprint session would read a half-replaced kun-claude.sh, and maintain.sh (which
# calls this script every day) would overwrite itself mid-run. The temp file sits in the
# destination directory so the `mv` is a same-filesystem rename.
atomic_copy() {
    local dest="${*: -1}" src base tmp
    for src in "${@:1:$#-1}"; do
        [ -f "$src" ] || continue
        base=$(basename "$src")
        tmp="$dest/.$base.kun-tmp.$$"
        cp -p "$src" "$tmp" 2>/dev/null || { rm -f "$tmp"; continue; }
        case "$base" in *.sh) chmod 755 "$tmp" ;; esac
        mv -f "$tmp" "$dest/$base" 2>/dev/null || rm -f "$tmp"
    done
}

atomic_copy "$KUN_DIR/.claude/scripts/"*.sh "$KUN_DIR/.claude/scripts/"*.ps1 \
    "$KUN_DIR/.claude/scripts/"*.json "$KUN_DIR/.claude/scripts/"*.md "$CLAUDE_DIR/scripts"
info "scripts"

# Shared script libs (health.sh sources lib/agents.sh — keep the installed
# copy self-contained instead of leaning on the ~/kun fallback)
if [ -d "$KUN_DIR/.claude/scripts/lib" ]; then
    mkdir -p "$CLAUDE_DIR/scripts/lib"
    atomic_copy "$KUN_DIR/.claude/scripts/lib/"* "$CLAUDE_DIR/scripts/lib"
    info "scripts/lib"
fi

# User-global hooks (e.g. session-maintain-status.sh runs in EVERY project,
# so it must live under ~/.claude/hooks, not only inside the kun repo)
if [ -d "$KUN_DIR/.claude/hooks" ]; then
    atomic_copy "$KUN_DIR/.claude/hooks/"*.sh "$CLAUDE_DIR/hooks"
    info "hooks"
fi

# Engine helpers MCP servers and skills call by path (chrome-devtools-mcp.sh is
# the chrome-devtools MCP command; greenlist/chrome-debug serve /auth). Personal
# files already in ~/.claude/bin are left alone — only same-named ones refresh.
if [ -d "$KUN_DIR/.claude/bin" ]; then
    mkdir -p "$CLAUDE_DIR/bin"
    atomic_copy "$KUN_DIR/.claude/bin/"*.sh "$CLAUDE_DIR/bin"
    # gabriel, d and kun have no extension (they are commands on PATH), so the *.sh glob misses them
    for cmd in gabriel d kun; do
        [ -f "$KUN_DIR/.claude/bin/$cmd" ] || continue
        cp -p "$KUN_DIR/.claude/bin/$cmd" "$CLAUDE_DIR/bin/.$cmd.kun-tmp.$$" 2>/dev/null \
            && chmod 755 "$CLAUDE_DIR/bin/.$cmd.kun-tmp.$$" && mv -f "$CLAUDE_DIR/bin/.$cmd.kun-tmp.$$" "$CLAUDE_DIR/bin/$cmd"
    done
    info "bin"
fi

say ""

# ── Full config (universal — every machine is a full autonomous worker) ──
# Role no longer scopes capability; it's only a label + secrets-trust tier.
# Secrets stay scoped via which Gist you're handed — MCP servers without a
# key simply don't connect, so a full mcp.json is safe everywhere.
say "${B}Full config${NC}"

# Commands are retired — kun verbs are skills now (a same-named skill shadows a
# command anyway). Prune stale ~/.claude/commands copies of migrated names.
PRUNED=0
for stale in "$CLAUDE_DIR/commands/"*.md; do
    [ -e "$stale" ] || continue
    base="$(basename "$stale" .md)"
    if [ -f "$KUN_DIR/.claude/skills/$base/SKILL.md" ]; then
        rm -f "$stale"
        PRUNED=$((PRUNED + 1))
    fi
done
[ "$PRUNED" -gt 0 ] && info "pruned $PRUNED shadowed command(s)"

# All workflows (saved multi-agent scripts: handover.js, qa.js — resolved by Workflow({ name }))
if [ -d "$KUN_DIR/.claude/workflows" ]; then
    mkdir -p "$CLAUDE_DIR/workflows"
    cp "$KUN_DIR/.claude/workflows/"*.js "$CLAUDE_DIR/workflows/" 2>/dev/null || true
    WF_COUNT=$(ls "$CLAUDE_DIR/workflows/"*.js 2>/dev/null | wc -l | tr -d ' ')
    info "workflows ($WF_COUNT)"
fi

# All kun-authored skills (each is a dir: SKILL.md + optional scripts/ + references/)
if [ -d "$KUN_DIR/.claude/skills" ]; then
    cp -r "$KUN_DIR/.claude/skills/"* "$CLAUDE_DIR/skills/" 2>/dev/null || true
    SKILL_COUNT=$(ls -d "$CLAUDE_DIR/skills/"*/ 2>/dev/null | wc -l | tr -d ' ')
    info "skills ($SKILL_COUNT)"
fi

# ── The control room's choices ───────────────────────────────────
# Machine writes ~/.kun/machine/disabled.json: items a person turned off (`disabled`) or removed
# (`removed`). The copy steps above put every engine item back, so take those out again before
# the manifest is written. Only skill/agent/rule ids with a plain name are honoured; a missing or
# unreadable file does nothing.
KUN_HOME="${KUN_HOME:-$HOME/.kun}"
DISABLED_FILE="$KUN_HOME/machine/disabled.json"
if [ -f "$DISABLED_FILE" ]; then
    SKIP_COUNT=$(python3 - "$DISABLED_FILE" "$CLAUDE_DIR" <<'PYEOF' 2>/dev/null || echo 0
import json, os, re, shutil, sys

path, claude = sys.argv[1], sys.argv[2]
try:
    with open(path) as f:
        data = json.load(f)
    ids = list((data.get("disabled") or {}).keys()) + list(data.get("removed") or [])
except Exception:
    print(0)
    sys.exit(0)

dirs = {"skill": ("skills", "{}", True), "agent": ("agents", "{}.md", False), "rule": ("rules", "{}.md", False)}
count = 0
for ident in ids:
    if not isinstance(ident, str) or ":" not in ident:
        continue
    kind, name = ident.split(":", 1)
    if kind not in dirs or not re.fullmatch(r"[a-z0-9-]+", name):
        continue
    sub, pattern, is_dir = dirs[kind]
    target = os.path.join(claude, sub, pattern.format(name))
    if is_dir and os.path.isdir(target) and not os.path.islink(target):
        shutil.rmtree(target)
        count += 1
    elif not is_dir and os.path.isfile(target):
        os.remove(target)
        count += 1
print(count)
PYEOF
    )
    [ "${SKIP_COUNT:-0}" -gt 0 ] 2>/dev/null && info "control room: kept $SKIP_COUNT disabled/removed item(s) out of ~/.claude"
fi

# ── Manifest prune ───────────────────────────────────────────────
# ~/.claude mixes engine-managed items with personal ones. The manifest
# records what THIS installer shipped; a manifest-listed item that has since
# left the kun source gets pruned. Personal (non-manifest) items are never
# touched, and the first run (no manifest yet) prunes nothing.
MANIFEST="$CLAUDE_DIR/.kun-manifest.json"
PRUNE_OUT=$(python3 - "$KUN_DIR" "$CLAUDE_DIR" "$MANIFEST" <<'PYEOF'
import json, os, shutil, sys, time

kun, claude, manifest_path = sys.argv[1], sys.argv[2], sys.argv[3]

def names(path, kind):
    if not os.path.isdir(path):
        return []
    if kind == "dir":
        return sorted(d for d in os.listdir(path) if os.path.isdir(os.path.join(path, d)))
    return sorted(f for f in os.listdir(path) if f.endswith(kind))

src = {
    "skills":    names(os.path.join(kun, ".claude/skills"), "dir"),
    "agents":    names(os.path.join(kun, ".claude/agents"), ".md"),
    "workflows": names(os.path.join(kun, ".claude/workflows"), ".js"),
    "rules":     names(os.path.join(kun, ".claude/rules-global"), ".md"),
}

pruned = []
if os.path.isfile(manifest_path):
    try:
        with open(manifest_path) as f:
            old = json.load(f)
    except Exception:
        old = {}
    targets = {
        "skills":    (os.path.join(claude, "skills"), True),
        "agents":    (os.path.join(claude, "agents"), False),
        "workflows": (os.path.join(claude, "workflows"), False),
        "rules":     (os.path.join(claude, "rules"), False),
    }
    for key, (base, is_dir) in targets.items():
        for name in old.get(key, []):
            if name in src[key]:
                continue  # still shipped by the engine
            target = os.path.join(base, name)
            if is_dir and os.path.isdir(target):
                shutil.rmtree(target)
                pruned.append(f"{key}/{name}")
            elif not is_dir and os.path.isfile(target):
                os.remove(target)
                pruned.append(f"{key}/{name}")

new = {"schema": 1, "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), **src}
tmp = manifest_path + ".tmp"
with open(tmp, "w") as f:
    json.dump(new, f, indent=2)
    f.write("\n")
os.replace(tmp, manifest_path)

print(len(pruned))
for p in pruned:
    print(p)
PYEOF
) || PRUNE_OUT="0"
PRUNE_COUNT=$(echo "$PRUNE_OUT" | head -1)
if [ "${PRUNE_COUNT:-0}" -gt 0 ] 2>/dev/null; then
    info "pruned $PRUNE_COUNT stale engine item(s): $(echo "$PRUNE_OUT" | tail -n +2 | tr '\n' ' ')"
else
    info "manifest current (no stale engine items)"
fi

# Full agent index
if [ -f "$KUN_DIR/.claude/agents/_index.md" ]; then
    cp "$KUN_DIR/.claude/agents/_index.md" "$CLAUDE_DIR/agents/_index.md"
    info "agent index (_index.md)"
fi

# Full settings + hooks — engine-defined keys win, but personal top-level
# keys the engine doesn't define (model, effortLevel, voice, …) survive the
# refresh. Anything deeper than top level is engine territory.
SRC_SETTINGS="$KUN_DIR/.claude/settings.json"
# Windows settings only on Windows shells. Until 2026-11-01 this tested `!= Darwin`,
# which handed Linux the Windows file: no destructive-bash guard, no prompt hook.
case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*)
        [ -f "$KUN_DIR/.claude/settings-windows.json" ] && SRC_SETTINGS="$KUN_DIR/.claude/settings-windows.json" ;;
esac
python3 - "$SRC_SETTINGS" "$CLAUDE_DIR/settings.json" <<'PYEOF' || cp "$SRC_SETTINGS" "$CLAUDE_DIR/settings.json"
import json, os, sys
src_path, dst_path = sys.argv[1], sys.argv[2]
with open(src_path) as f:
    merged = json.load(f)
if os.path.isfile(dst_path):
    try:
        with open(dst_path) as f:
            old = json.load(f)
        for key, value in old.items():
            if key not in merged:
                merged[key] = value  # personal key — preserve
    except Exception:
        pass  # unreadable old settings — engine copy wins wholesale
tmp = dst_path + ".tmp"
with open(tmp, "w") as f:
    json.dump(merged, f, indent=2)
    f.write("\n")
os.replace(tmp, dst_path)
PYEOF
chmod 600 "$CLAUDE_DIR/settings.json" 2>/dev/null || true
info "settings (engine keys refreshed, personal keys preserved)"

# Full MCP fleet — copy AND register. Both are needed, for different reasons.
#
# The copy below is NOT what makes MCP work: Claude Code reads ~/.claude.json
# (user/local scope) and a project-root .mcp.json — never ~/.claude/mcp.json.
# For a long time that made this whole block a no-op, and the "26-server fleet"
# never loaded. The copy stays anyway because health.sh hard-FAILS when
# ~/.claude/mcp.json is absent and derives ROLE from it.
#
# The loop after it is what actually registers the catalog with Claude Code.
if [ -f "$KUN_DIR/.claude/mcp.json" ]; then
    # The catalog is authored on one Mac; its absolute paths name that home folder.
    # Rewrite them to this machine's $HOME for both the copy and the registration.
    sed "s#/Users/abdout#$HOME#g" "$KUN_DIR/.claude/mcp.json" > "$CLAUDE_DIR/mcp.json"
    chmod 600 "$CLAUDE_DIR/mcp.json" 2>/dev/null || true
    MCP_COUNT=$(grep -c '"description"' "$CLAUDE_DIR/mcp.json" 2>/dev/null || echo 0)
    info "MCP catalog copied ($MCP_COUNT) — health input, not the live config"

    # MarkItDown's server is a uv tool: install it once so `uvx markitdown-mcp`
    # reuses one environment. Without it uvx built a fresh 369 MB environment per
    # session start (~75 copies piled up in ~/.cache/uv, found 2026-09-27).
    if command -v uv &>/dev/null && ! uv tool list 2>/dev/null | grep -q '^markitdown-mcp '; then
        uv tool install 'markitdown-mcp==0.0.1a7' >/dev/null 2>&1 \
            && info "markitdown-mcp installed as a uv tool" \
            || info "markitdown-mcp install skipped (uv tool install failed)"
    fi

    # Idempotent: `claude mcp get` short-circuits anything already registered, so
    # re-running setup costs one cheap lookup per server and changes nothing.
    # `del(.description)` strips kun's own annotation — it is not part of the MCP
    # server schema, and leaving it in is the kind of thing that fails silently.
    if command -v claude &>/dev/null && command -v jq &>/dev/null; then
        MCP_NEW=0
        # `$skipRegistration` marks a server that is real and documented but must
        # NOT be registered — today that is `vercel`, whose tools already arrive
        # via the claude.ai connector, so registering it too would put two Vercel
        # servers in every session.
        for name in $(jq -r '.mcpServers | to_entries[] | select(.value["$skipRegistration"] != true) | .key' "$KUN_DIR/.claude/mcp.json"); do
            claude mcp get "$name" >/dev/null 2>&1 && continue
            # add-json takes the JSON as an argument. Piping it with "-" passes the
            # literal string "-", which is rejected: every fresh install printed
            # "skipped" for each server and registered none (fixed 2026-11-02).
            # A variable's value is not re-expanded, so literal ${VAR} survives.
            spec=$(jq -c ".mcpServers.\"$name\" | del(.description, .\"\$skipRegistration\", .\"\$skipRegistration_why\", .\"\$passEnv\", .\"\$passEnv_why\")" "$CLAUDE_DIR/mcp.json")
            if [ -n "$spec" ] && claude mcp add-json -s user "$name" "$spec" >/dev/null 2>&1; then
                MCP_NEW=$((MCP_NEW + 1))
            else
                info "MCP registration skipped: $name"
            fi
        done
        [ "$MCP_NEW" -gt 0 ] && info "MCP servers registered ($MCP_NEW new)" \
            || info "MCP servers already registered"
    else
        info "MCP registration skipped — needs both claude and jq on PATH"
    fi
fi

# Antigravity bridge — the secondary agent (`agy`) reuses the same MCP fleet,
# skills, and playbook. Ship the doctrine template, then wire ~/.gemini/.
mkdir -p "$CLAUDE_DIR/antigravity"
cp "$KUN_DIR/.claude/antigravity/"* "$CLAUDE_DIR/antigravity/" 2>/dev/null || true
if [ -f "$KUN_DIR/.claude/scripts/antigravity-sync.sh" ]; then
    if [ "$QUIET" = 1 ]; then
        bash "$KUN_DIR/.claude/scripts/antigravity-sync.sh" >/dev/null 2>&1 || true
    else
        bash "$KUN_DIR/.claude/scripts/antigravity-sync.sh"
    fi
fi

# Native config for every other agent (fcc, codex, opencode, agy; hermes stays a dry-run) —
# `kun compile`. Skipped when this run was itself started by compile (setup.sh is its claude adapter).
if [ -z "${KUN_COMPILE_ACTIVE:-}" ] && command -v node >/dev/null 2>&1 && [ -f "$KUN_DIR/.claude/scripts/compile/index.mjs" ]; then
    node "$KUN_DIR/.claude/scripts/compile/index.mjs" --all --quiet --from-setup || info "kun compile reported drift (run: kun compile --check --all)"
fi

# Post-merge hook: a pull that moves the kun source re-compiles the agents. Installed only if absent.
if [ -d "$KUN_DIR/.git/hooks" ] && [ ! -e "$KUN_DIR/.git/hooks/post-merge" ] && [ -f "$KUN_DIR/.claude/templates/post-merge.sh" ]; then
    cp "$KUN_DIR/.claude/templates/post-merge.sh" "$KUN_DIR/.git/hooks/post-merge" && chmod 755 "$KUN_DIR/.git/hooks/post-merge"
    info "git post-merge hook (kun compile)"
fi

# Commit-msg hook: no issue, no commit (databayt/kun#214). Every databayt clone under $HOME gets
# it, so people, agy and opencode meet the same gate as Claude's PreToolUse hook. A repo's own
# commit-msg hook is never replaced; ours (it names kun#214) is refreshed.
if [ -f "$KUN_DIR/.claude/templates/commit-msg.sh" ]; then
    n_gate=0
    for d in "$HOME"/*/; do
        [ -d "$d.git/hooks" ] || continue
        git -C "$d" remote get-url origin 2>/dev/null | grep -q 'github.com[:/]databayt/' || continue
        h="$d.git/hooks/commit-msg"
        if [ ! -e "$h" ] || grep -q 'kun#214' "$h" 2>/dev/null; then
            cp "$KUN_DIR/.claude/templates/commit-msg.sh" "$h" && chmod 755 "$h" && n_gate=$((n_gate + 1))
        fi
    done
    info "git commit-msg issue gate in $n_gate databayt clone(s)"
fi

# Codebase clone (every machine)
CODEBASE_DIR="$HOME/codebase"
if [ ! -d "$CODEBASE_DIR" ]; then
    say ""
    say "${Y}Cloning codebase...${NC}"
    git clone git@github.com:databayt/codebase.git "$CODEBASE_DIR" 2>/dev/null || \
    git clone https://github.com/databayt/codebase.git "$CODEBASE_DIR" 2>/dev/null || \
    info "clone failed — run manually: git clone git@github.com:databayt/codebase.git ~/codebase"
fi

# Both installers below are for Mac and Linux: on Windows they exit 1, which would end this script (set -e).
# There the readiness steps install the CLIs (win.claude.cli).
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) ON_WINDOWS=1 ;; *) ON_WINDOWS="" ;; esac

# Claude CLI (install if missing)
if [ -z "$ON_WINDOWS" ] && ! command -v claude &> /dev/null; then
    say ""
    say "${Y}Installing Claude Code CLI...${NC}"
    curl -fsSL https://claude.ai/install.sh | sh
    export PATH="$HOME/.local/bin:$PATH"
fi

# Antigravity CLI — secondary agent (install if missing)
if [ -z "$ON_WINDOWS" ] && ! command -v agy &> /dev/null; then
    say ""
    say "${Y}Installing Antigravity CLI (secondary agent)...${NC}"
    curl -fsSL https://antigravity.google/cli/install.sh | bash
    export PATH="$HOME/.local/bin:$PATH"
fi

# Arm the daily maintain heartbeat (pull → refresh → health → report)
if [ -f "$KUN_DIR/.claude/scripts/maintain.sh" ]; then
    bash "$KUN_DIR/.claude/scripts/maintain.sh" --install --quiet || info "maintain scheduling failed (non-fatal)"
    info "maintain heartbeat armed"
fi

# The prompt router's index and the first awareness snapshot (both zero tokens). The
# daily heartbeat rebuilds/refreshes them after this; here they exist from minute one.
if command -v node >/dev/null 2>&1; then
    KUN_DIR="$KUN_DIR" node "$KUN_DIR/.claude/scripts/resolve.mjs" --build >/dev/null 2>&1 && info "router index built" || info "router index build failed (non-fatal)"
    KUN_DIR="$KUN_DIR" KUN_AWARE_NO_NOTIFY=1 node "$KUN_DIR/.claude/scripts/aware.mjs" --refresh --quiet >/dev/null 2>&1 && info "awareness snapshot taken" || info "awareness snapshot failed (non-fatal)"
fi

say ""

# ── Health check ─────────────────────────────────────────────────
say "${B}Health check${NC}"
ERRORS=0

# Core files
[ -f "$CLAUDE_DIR/CLAUDE.md" ] && pass "CLAUDE.md" || fail "CLAUDE.md missing"
[ -f "$CLAUDE_DIR/settings.json" ] && pass "settings.json" || fail "settings.json missing"
[ -f "$CLAUDE_DIR/mcp.json" ] && pass "mcp.json" || fail "mcp.json missing"

# JSON validity
if [ -f "$CLAUDE_DIR/settings.json" ]; then
    python3 -c "import json; json.load(open('$CLAUDE_DIR/settings.json'))" 2>/dev/null && \
        pass "settings.json valid JSON" || fail "settings.json invalid JSON"
fi
if [ -f "$CLAUDE_DIR/mcp.json" ]; then
    python3 -c "import json; json.load(open('$CLAUDE_DIR/mcp.json'))" 2>/dev/null && \
        pass "mcp.json valid JSON" || fail "mcp.json invalid JSON"
fi

# Antigravity bridge (~/.gemini — secondary agent reuses the kun config)
if [ -f "$HOME/.gemini/config/mcp_config.json" ]; then
    python3 -c "import json; json.load(open('$HOME/.gemini/config/mcp_config.json'))" 2>/dev/null && \
        pass "antigravity mcp_config.json valid JSON" || fail "antigravity mcp_config.json invalid JSON"
else
    info "antigravity mcp_config.json missing (run antigravity-sync.sh)"
fi
[ -e "$HOME/.gemini/AGENTS.md" ] && pass "antigravity AGENTS.md → playbook" || info "antigravity AGENTS.md missing"
[ -e "$HOME/.gemini/skills" ]    && pass "antigravity skills → ~/.claude/skills" || info "antigravity skills missing"

# Directories
[ -d "$CLAUDE_DIR/agents" ] && [ "$(ls "$CLAUDE_DIR/agents/"*.md 2>/dev/null | wc -l)" -gt 0 ] && \
    pass "agents/ ($AGENT_COUNT files)" || fail "agents/ empty"
[ -d "$CLAUDE_DIR/skills" ] && [ "$(ls -d "$CLAUDE_DIR/skills/"*/ 2>/dev/null | wc -l)" -gt 0 ] && \
    pass "skills/ ($SKILL_COUNT dirs)" || fail "skills/ empty"
[ -d "$CLAUDE_DIR/rules" ] && pass "rules/" || fail "rules/ missing"
[ -d "$CLAUDE_DIR/memory" ] && pass "memory/" || fail "memory/ missing"

# Agent index
[ -f "$CLAUDE_DIR/agents/_index.md" ] && \
    pass "agent index" || info "no agent index (using all agents)"

# Manifest
[ -f "$MANIFEST" ] && pass "manifest (.kun-manifest.json)" || fail "manifest missing"

# Permissions
SETTINGS_PERM=$(stat -f "%Lp" "$CLAUDE_DIR/settings.json" 2>/dev/null || stat -c "%a" "$CLAUDE_DIR/settings.json" 2>/dev/null)
MCP_PERM=$(stat -f "%Lp" "$CLAUDE_DIR/mcp.json" 2>/dev/null || stat -c "%a" "$CLAUDE_DIR/mcp.json" 2>/dev/null)
[[ "$SETTINGS_PERM" == "600" ]] && pass "settings.json permissions (600)" || info "settings.json permissions ($SETTINGS_PERM)"
[[ "$MCP_PERM" == "600" ]] && pass "mcp.json permissions (600)" || info "mcp.json permissions ($MCP_PERM)"

# CLI
command -v claude &> /dev/null && pass "claude CLI installed" || fail "claude CLI not found"

# Orchestration layer (2026-11-01): awareness, router, ledger
command -v node &> /dev/null && pass "node (router + awareness)" || info "node missing — router and awareness fall back to the bash hooks"
[ -f "$HOME/.claude/kun-index.json" ] && pass "router index (~/.claude/kun-index.json)" || info "router index not built yet — node ~/kun/.claude/scripts/resolve.mjs --build"
[ -f "$HOME/.claude/state/aware.md" ] && pass "awareness snapshot (~/.claude/state/aware.md)" || info "no awareness snapshot yet — node ~/kun/.claude/scripts/aware.mjs"
[ -x "$CLAUDE_DIR/bin/kun-claude.sh" ] && pass "headless ledger wrapper (kun-claude.sh)" || info "kun-claude.sh not installed"
command -v agy &> /dev/null && pass "agy CLI (secondary)" || info "agy CLI not installed (optional)"

say ""

# ── Summary ──────────────────────────────────────────────────────
if [ $ERRORS -eq 0 ]; then
    say "${G}Setup complete${NC} — $ROLE ($MODE)"
else
    echo -e "${Y}Setup complete with $ERRORS issue(s)${NC} — $ROLE ($MODE)"
fi

say ""
say "${D}Config: $CLAUDE_DIR${NC}"
say "${D}Re-run anytime: cd ~/kun && bash .claude/scripts/setup.sh $ROLE${NC}"
