#!/bin/bash
# Kun Config Health Check — verify and report Claude Code config health
# Usage: bash ~/.claude/scripts/health.sh [--report]
# --report: post results to the Config Health Dashboard issue in databayt/kun
#           (discovered by label `config-health`; created if absent).
# The daily maintain heartbeat (maintain.sh) runs this and posts weekly/on-RED.

set -e

CLAUDE_DIR="$HOME/.claude"
REPORT="${1:-}"
JSON_OUT=0
[ "$REPORT" = "--json" ] && { JSON_OUT=1; REPORT=""; }
JSON_ROWS=""
TIMESTAMP=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
HOSTNAME=$(hostname -s 2>/dev/null || echo "unknown")
OS=$(uname -s)
ERRORS=0
WARNINGS=0
CHECKS=""

# JSON validity runs in Node (lib/setup-json.mjs, beside this script in the repo and in ~/.claude/scripts);
# python3 only when node is missing. A laptop without python3 would otherwise report valid JSON as invalid.
SETUP_JSON="$(cd "$(dirname "$0")" && pwd)/lib/setup-json.mjs"
json_valid() {
    if command -v node >/dev/null 2>&1 && [ -f "$SETUP_JSON" ]; then node "$SETUP_JSON" valid "$1" 2>/dev/null
    else python3 -c "import json,sys; json.load(open(sys.argv[1]))" "$1" 2>/dev/null
    fi
}

check() {
    local status="$1" name="$2" detail="$3"
    JSON_ROWS="${JSON_ROWS}${status}"$'\x1f'"${name}"$'\x1f'"${detail}"$'\n'
    if [[ "$status" == "pass" ]]; then
        CHECKS="${CHECKS}| ✅ | ${name} | ${detail} |\n"
    elif [[ "$status" == "warn" ]]; then
        CHECKS="${CHECKS}| ⚠️ | ${name} | ${detail} |\n"
        WARNINGS=$((WARNINGS + 1))
    else
        CHECKS="${CHECKS}| ❌ | ${name} | ${detail} |\n"
        ERRORS=$((ERRORS + 1))
    fi
}

# ── Detect role from mcp.json ───────────────────────────────────
ROLE="unknown"
if [ -f "$CLAUDE_DIR/mcp.json" ]; then
    if grep -q '"shadcn"' "$CLAUDE_DIR/mcp.json" 2>/dev/null; then
        ROLE="engineer"
    elif grep -q '"linear"' "$CLAUDE_DIR/mcp.json" 2>/dev/null; then
        ROLE="business"
    elif grep -q '"figma"' "$CLAUDE_DIR/mcp.json" 2>/dev/null; then
        ROLE="content"
    elif grep -q '"posthog"' "$CLAUDE_DIR/mcp.json" 2>/dev/null; then
        ROLE="ops"
    fi
fi

# ── Core files ───────────────────────────────────────────────────
[ -f "$CLAUDE_DIR/CLAUDE.md" ] && check pass "CLAUDE.md" "exists" || check fail "CLAUDE.md" "missing"
[ -f "$CLAUDE_DIR/settings.json" ] && check pass "settings.json" "exists" || check fail "settings.json" "missing"
[ -f "$CLAUDE_DIR/mcp.json" ] && check pass "mcp.json" "exists" || check fail "mcp.json" "missing"

# ── JSON validity ────────────────────────────────────────────────
if [ -f "$CLAUDE_DIR/settings.json" ]; then
    json_valid "$CLAUDE_DIR/settings.json" && \
        check pass "settings.json" "valid JSON" || check fail "settings.json" "invalid JSON"
fi
if [ -f "$CLAUDE_DIR/mcp.json" ]; then
    json_valid "$CLAUDE_DIR/mcp.json" && \
        check pass "mcp.json" "valid JSON" || check fail "mcp.json" "invalid JSON"
fi

# ── Directories ──────────────────────────────────────────────────
AGENT_COUNT=$(ls "$CLAUDE_DIR/agents/"*.md 2>/dev/null | wc -l | tr -d ' ')
SKILL_COUNT=$(ls -d "$CLAUDE_DIR/skills/"*/ 2>/dev/null | wc -l | tr -d ' ')
RULE_COUNT=$(ls "$CLAUDE_DIR/rules/"*.md 2>/dev/null | wc -l | tr -d ' ')

[ "$AGENT_COUNT" -gt 0 ] && check pass "agents/" "$AGENT_COUNT files" || check fail "agents/" "empty"
[ "$SKILL_COUNT" -gt 0 ] && check pass "skills/" "$SKILL_COUNT dirs" || check fail "skills/" "empty"
[ "$RULE_COUNT" -gt 0 ] && check pass "rules/" "$RULE_COUNT files" || check warn "rules/" "empty"
[ -d "$CLAUDE_DIR/memory" ] && check pass "memory/" "exists" || check warn "memory/" "missing"

# ── MCP server count (universal — every machine gets the full fleet) ──
# Secrets are scoped, not config: a server without a key just doesn't
# connect, so the full mcp.json is expected on every machine. Expectations
# come from engine.json (the declared truth) with hardcoded fallbacks.
EXPECTED=18
EXPECTED_SKILLS=30
ENGINE_JSON_SRC="${KUN_ROOT:-$HOME/kun}/.claude/engine.json"
if [ -f "$ENGINE_JSON_SRC" ] && command -v jq &> /dev/null; then
    EXPECTED=$(jq -r '.counts.project_mcp // 18' "$ENGINE_JSON_SRC")
    EXPECTED_SKILLS=$(jq -r '.counts.project_skills // 30' "$ENGINE_JSON_SRC")
fi
if [ -f "$CLAUDE_DIR/mcp.json" ]; then
    MCP_COUNT=$(grep -c '"description"' "$CLAUDE_DIR/mcp.json" 2>/dev/null || echo 0)
    [ "$MCP_COUNT" -ge "$EXPECTED" ] && check pass "MCP servers" "$MCP_COUNT (expected ≥$EXPECTED)" || \
        check warn "MCP servers" "$MCP_COUNT (expected ≥$EXPECTED)"
fi

# ── Expected skills (universal — full skill set on every machine; commands retired) ──
[ "$SKILL_COUNT" -ge "$EXPECTED_SKILLS" ] && check pass "skills" "$SKILL_COUNT (expected ≥$EXPECTED_SKILLS)" || \
    check warn "skills" "$SKILL_COUNT (expected ≥$EXPECTED_SKILLS)"
LEFTOVER_CMDS=$(ls "$CLAUDE_DIR/commands/"*.md 2>/dev/null | wc -l | tr -d ' ')
[ "$LEFTOVER_CMDS" = "0" ] && check pass "commands retired" "none left" || \
    check warn "commands retired" "$LEFTOVER_CMDS stale file(s) in ~/.claude/commands — re-run setup.sh to prune"

# ── Permissions ──────────────────────────────────────────────────
if [ -f "$CLAUDE_DIR/settings.json" ]; then
    PERM=$(stat -f "%Lp" "$CLAUDE_DIR/settings.json" 2>/dev/null || stat -c "%a" "$CLAUDE_DIR/settings.json" 2>/dev/null)
    [[ "$PERM" == "600" ]] && check pass "settings perms" "600" || check warn "settings perms" "$PERM (should be 600)"
fi
if [ -f "$CLAUDE_DIR/mcp.json" ]; then
    PERM=$(stat -f "%Lp" "$CLAUDE_DIR/mcp.json" 2>/dev/null || stat -c "%a" "$CLAUDE_DIR/mcp.json" 2>/dev/null)
    [[ "$PERM" == "600" ]] && check pass "mcp perms" "600" || check warn "mcp perms" "$PERM (should be 600)"
fi

# ── CLI + agent matrix ───────────────────────────────────────────
if command -v claude &> /dev/null; then
    CLI_VERSION=$(claude --version 2>/dev/null | head -1 || echo "unknown")
    check pass "claude CLI" "$CLI_VERSION"
else
    check fail "claude CLI" "not installed"
fi

# Agent fleet matrix (c/a/o/claw) — claude is required, the rest are lanes.
AGENTS_LIB="$(dirname "${BASH_SOURCE[0]}")/lib/agents.sh"
[ -f "$AGENTS_LIB" ] || AGENTS_LIB="$HOME/kun/.claude/scripts/lib/agents.sh"
if [ -f "$AGENTS_LIB" ]; then
    # shellcheck disable=SC1090
    . "$AGENTS_LIB"
    command -v agy &>/dev/null && check pass "agent: agy" "$(agy --version 2>/dev/null | head -1)" || check warn "agent: agy" "not installed (secondary lane)"
    if command -v opencode &>/dev/null; then
        if _ag_opencode_bypass; then
            check pass "agent: opencode" "$(opencode --version 2>/dev/null | head -1) · permission: allow"
        else
            check warn "agent: opencode" "installed, bypass config not set (run onboarding or agents_configure_opencode)"
        fi
    else
        check warn "agent: opencode" "not installed (tertiary lane)"
    fi
    command -v hermes &>/dev/null && check pass "agent: hermes" "$(hermes --version 2>/dev/null | head -1) (gateway)" || check warn "agent: hermes" "not installed (optional gateway)"
    if _ag_alias_present c claude && _ag_alias_present a agy && _ag_alias_present o opencode && _ag_alias_present h hermes; then
        check pass "agent aliases" "c a o h"
    else
        MISSING_ALIASES=""
        _ag_alias_present c claude || MISSING_ALIASES="$MISSING_ALIASES c"
        _ag_alias_present a agy || MISSING_ALIASES="$MISSING_ALIASES a"
        _ag_alias_present o opencode || MISSING_ALIASES="$MISSING_ALIASES o"
        _ag_alias_present h hermes || MISSING_ALIASES="$MISSING_ALIASES h"
        check warn "agent aliases" "missing:$MISSING_ALIASES — onboarding writes the block"
    fi
fi

# ── Token pool (scripts/harvest/ — OmniRoute + providers.json) ─
POOL_STATE="$CLAUDE_DIR/state/harvest.json"
if command -v omniroute &> /dev/null; then
    if [ -f "$POOL_STATE" ] && command -v python3 &> /dev/null; then
        POOL_LINE=$(python3 - "$POOL_STATE" <<'PY'
import json, sys, time, datetime
d = json.load(open(sys.argv[1]))
age = int((time.time() - datetime.datetime.fromisoformat(d["updated"].replace("Z", "+00:00")).timestamp()) / 60)
free = [p for p in d["providers"] if p["enabled"] and p["tier"] in ("keyless", "free", "free-capped")]
on = [p["id"] for p in free if p["status"] in ("connected", "direct-ok")]
dry = [p["id"] for p in free if p["status"] == "exhausted"]
level = "pass" if d["gateway"]["status"] == "ok" and d.get("pool_ready") and age <= 120 else "warn"
print(f"{level}|gateway {d['gateway']['status']}, {len(on)}/{len(free)} free sources on" + (f", dry: {','.join(dry)}" if dry else "") + f", ledger {age} min old")
PY
)
        check "${POOL_LINE%%|*}" "token pool" "${POOL_LINE#*|}"
    else
        check warn "token pool" "no ledger — node .claude/scripts/harvest/omni.mjs setup, then job.sh --install"
    fi
fi

# ── Maintain heartbeat (the machine supervises itself) ──────────
MAINTAIN_STATE="$CLAUDE_DIR/.kun-maintain.json"
if [ -f "$MAINTAIN_STATE" ] && command -v python3 &> /dev/null; then
    M_TS=$(python3 -c "import json;print(json.load(open('$MAINTAIN_STATE')).get('ts',''))" 2>/dev/null)
    M_VERDICT=$(python3 -c "import json;print(json.load(open('$MAINTAIN_STATE')).get('verdict',''))" 2>/dev/null)
    if [ -n "$M_TS" ]; then
        M_EPOCH=$(date -j -u -f "%Y-%m-%dT%H:%M:%SZ" "$M_TS" +%s 2>/dev/null || date -u -d "$M_TS" +%s 2>/dev/null || echo 0)
        M_AGE_H=$(( ($(date +%s) - M_EPOCH) / 3600 ))
        if [ "$M_AGE_H" -le 48 ]; then
            check pass "maintain heartbeat" "last run ${M_AGE_H}h ago ($M_VERDICT)"
        else
            check warn "maintain heartbeat" "stale — ${M_AGE_H}h since last run; check the scheduler (maintain.sh --status)"
        fi
    else
        check warn "maintain heartbeat" "state unreadable — run: bash ~/.claude/scripts/maintain.sh"
    fi
else
    check warn "maintain heartbeat" "never ran — arm it: bash ~/.claude/scripts/maintain.sh --install"
fi

# ── Staleness (last setup run) ───────────────────────────────────
# Measures .kun-manifest.json, which setup.sh rewrites on EVERY run. It used to
# measure ~/.claude/CLAUDE.md — a file setup deliberately never overwrites — so
# "re-run setup" could never clear the check it recommended.
AGE_FILE="$CLAUDE_DIR/.kun-manifest.json"
[ -f "$AGE_FILE" ] || AGE_FILE="$CLAUDE_DIR/CLAUDE.md"
if [ -f "$AGE_FILE" ]; then
    if [[ "$OS" == "Darwin" ]]; then
        MOD_EPOCH=$(stat -f %m "$AGE_FILE")
    else
        MOD_EPOCH=$(stat -c %Y "$AGE_FILE")
    fi
    NOW_EPOCH=$(date +%s)
    AGE_DAYS=$(( (NOW_EPOCH - MOD_EPOCH) / 86400 ))
    if [ "$AGE_DAYS" -le 7 ]; then
        check pass "config age" "${AGE_DAYS}d old"
    elif [ "$AGE_DAYS" -le 30 ]; then
        check warn "config age" "${AGE_DAYS}d old — consider re-running setup"
    else
        check fail "config age" "${AGE_DAYS}d old — stale, re-run setup"
    fi
fi

# ── Engine consistency (kun repo) ────────────────────────────────
# Reads the kun repo's .claude/engine.json (single source of truth) and warns
# when docs or repo reality drift from it. Skipped on machines without ~/kun.
KUN_ROOT="${KUN_ROOT:-$HOME/kun}"
ENGINE_JSON="$KUN_ROOT/.claude/engine.json"
if [ -f "$ENGINE_JSON" ] && command -v jq &> /dev/null; then
    EC_AGENTS=$(jq -r '.counts.project_agents' "$ENGINE_JSON")
    EC_SKILLS=$(jq -r '.counts.project_skills' "$ENGINE_JSON")
    EC_CARDS=$(jq -r '.counts.pattern_cards' "$ENGINE_JSON")
    EC_RULES=$(jq -r '.counts.project_rules' "$ENGINE_JSON")
    EC_DOMAIN_RULES=$(jq -r '.counts.domain_rules' "$ENGINE_JSON")
    EC_MCP=$(jq -r '.counts.project_mcp' "$ENGINE_JSON")
    ER_AGENTS=$(find "$KUN_ROOT/.claude/agents" -maxdepth 1 -name '*.md' ! -name '_index*' 2>/dev/null | wc -l | tr -d ' ')
    ER_SKILLS=$(find "$KUN_ROOT/.claude/skills" -mindepth 2 -maxdepth 2 -name 'SKILL.md' 2>/dev/null | wc -l | tr -d ' ')
    ER_CARDS=$(find "$KUN_ROOT/.claude/patterns/cards" -maxdepth 1 -name '*.md' 2>/dev/null | wc -l | tr -d ' ')
    ER_RULES=$(find "$KUN_ROOT/.claude/rules" "$KUN_ROOT/.claude/rules-global" -maxdepth 1 -name '*.md' 2>/dev/null | wc -l | tr -d ' ')
    ER_DOMAIN_RULES=$(find "$KUN_ROOT/.claude/rules-global" -mindepth 2 -name '*.md' ! -name '_*' 2>/dev/null | wc -l | tr -d ' ')
    ER_MCP=$(jq '.mcpServers | length' "$KUN_ROOT/.claude/mcp.json" 2>/dev/null || echo "?")
    [ "$EC_AGENTS" = "$ER_AGENTS" ] && check pass "engine agents" "$ER_AGENTS" || check warn "engine agents" "engine.json=$EC_AGENTS actual=$ER_AGENTS"
    [ "$EC_SKILLS" = "$ER_SKILLS" ] && check pass "engine skills" "$ER_SKILLS" || check warn "engine skills" "engine.json=$EC_SKILLS actual=$ER_SKILLS"
    [ "$EC_CARDS" = "$ER_CARDS" ] && check pass "engine cards" "$ER_CARDS" || check warn "engine cards" "engine.json=$EC_CARDS actual=$ER_CARDS"
    [ "$EC_RULES" = "$ER_RULES" ] && check pass "engine rules" "$ER_RULES" || check warn "engine rules" "engine.json=$EC_RULES actual=$ER_RULES"
    [ "$EC_DOMAIN_RULES" = "$ER_DOMAIN_RULES" ] && check pass "engine domain-rules" "$ER_DOMAIN_RULES" || check warn "engine domain-rules" "engine.json=$EC_DOMAIN_RULES actual=$ER_DOMAIN_RULES"
    [ "$EC_MCP" = "$ER_MCP" ] && check pass "engine mcp" "$ER_MCP" || check warn "engine mcp" "engine.json=$EC_MCP actual=$ER_MCP"
    # User-level counts were declared but never checked, so both drifted silently
    # (user_agents 46→50, user_skills 62→66, found 2026-08-06). The user fleet is
    # what the dispatch benchmark actually measures — it is not optional truth.
    EC_UAGENTS=$(jq -r '.counts.user_agents' "$ENGINE_JSON")
    EC_USKILLS=$(jq -r '.counts.user_skills' "$ENGINE_JSON")
    ER_UAGENTS=$(find "$HOME/.claude/agents" -maxdepth 1 -name '*.md' ! -name '_index*' 2>/dev/null | wc -l | tr -d ' ')
    ER_USKILLS=$(find "$HOME/.claude/skills" -mindepth 2 -maxdepth 2 -name 'SKILL.md' 2>/dev/null | wc -l | tr -d ' ')
    # Items a person disabled or removed in the Machine control room (~/.kun/machine/disabled.json)
    # are expected-absent: setup.sh keeps them out, so count them as present for the comparison.
    DISABLED_JSON="${KUN_HOME:-$HOME/.kun}/machine/disabled.json"
    if [ -f "$DISABLED_JSON" ]; then
        for dis_id in $(jq -r '((.disabled // {}) | keys[]), (.removed // [])[]' "$DISABLED_JSON" 2>/dev/null | grep -E '^(agent|skill):[a-z0-9-]+$'); do
            case "$dis_id" in
                agent:*) [ -f "$HOME/.claude/agents/${dis_id#agent:}.md" ] || ER_UAGENTS=$((ER_UAGENTS + 1)) ;;
                skill:*) [ -f "$HOME/.claude/skills/${dis_id#skill:}/SKILL.md" ] || ER_USKILLS=$((ER_USKILLS + 1)) ;;
            esac
        done
    fi
    [ "$EC_UAGENTS" = "$ER_UAGENTS" ] && check pass "engine user-agents" "$ER_UAGENTS" || check warn "engine user-agents" "engine.json=$EC_UAGENTS actual=$ER_UAGENTS"
    [ "$EC_USKILLS" = "$ER_USKILLS" ] && check pass "engine user-skills" "$ER_USKILLS" || check warn "engine user-skills" "engine.json=$EC_USKILLS actual=$ER_USKILLS"
    # CONFIG-BENCHMARK.md is excluded on purpose: it is a historical ledger of
    # re-benchmarks and adoptions, so it will always name retired versions —
    # recording that 11 skills were un-pinned FROM claude-opus-4-7 is the opposite
    # of staleness. Structural pinning is caught properly by lint-contracts.mjs,
    # which reads frontmatter and compares against engine.json rather than grepping
    # prose. This grep only guards against a retired model being presented as current.
    if grep -rq --exclude=CONFIG-BENCHMARK.md "Opus 4\.6\|Opus 4\.7\|claude-opus-4-6\|claude-opus-4-7" "$KUN_ROOT/docs" "$KUN_ROOT/.claude/CLAUDE.md" 2>/dev/null; then
        check warn "engine model refs" "stale Opus 4.6/4.7 in docs"
    else
        check pass "engine model refs" "$(jq -r '.model_label' "$ENGINE_JSON") canonical"
    fi
    # The count box must carry engine.json's numbers (a fixed list of old strings went stale itself:
    # it flagged "18 MCP Servers" the day that became the true count).
    if ! grep -q "$EC_AGENTS Agents" "$KUN_ROOT/docs/ARCHITECTURE.md" 2>/dev/null || ! grep -q "$EC_MCP MCP Servers" "$KUN_ROOT/docs/ARCHITECTURE.md" 2>/dev/null; then
        check warn "engine doc counts" "stale count box in ARCHITECTURE.md"
    else
        check pass "engine doc counts" "current"
    fi
    if [ -f "$KUN_ROOT/.claude/scripts/plugin.sh" ]; then
        if bash "$KUN_ROOT/.claude/scripts/plugin.sh" --check >/dev/null 2>&1; then
            check pass "plugin parity" "kun-stack + kun-company in sync"
        else
            check warn "plugin parity" "plugins drifted — run plugin.sh"
        fi
    fi
    if [ -f "$KUN_ROOT/.claude/scripts/vocab.mjs" ] && command -v node &> /dev/null; then
        if node "$KUN_ROOT/.claude/scripts/vocab.mjs" --check >/dev/null 2>&1; then
            check pass "vocabulary" "registry ↔ CLAUDE.md ↔ spellbook in sync"
        else
            check warn "vocabulary" "drift or dangling targets — run vocab.mjs"
        fi
    fi
    # Dispatch benchmark. engine.json holds DECLARED truth; skill-scores.json holds
    # MEASURED state — so health.sh checks only that the measurement is current and
    # that its guards still hold, never the score's value.
    if [ -f "$KUN_ROOT/.claude/scripts/extract-dispatch-cases.mjs" ] && command -v node &> /dev/null; then
        if node "$KUN_ROOT/.claude/scripts/extract-dispatch-cases.mjs" --check >/dev/null 2>&1; then
            check pass "dispatch cases" "corpus_hash + listing budget in bounds"
        else
            check warn "dispatch cases" "guard violation — run extract-dispatch-cases.mjs --check"
        fi
        if [ -f "$KUN_ROOT/.claude/scripts/lint-contracts.mjs" ]; then
            if node "$KUN_ROOT/.claude/scripts/lint-contracts.mjs" --check >/dev/null 2>&1; then
                check pass "skill contracts" "declared references resolve"
            else
                check warn "skill contracts" "run lint-contracts.mjs — a skill declares something that no longer resolves"
            fi
        fi
        SCORES="$KUN_ROOT/.claude/memory/skill-scores.json"
        if [ -f "$SCORES" ]; then
            EC_SCORED=$(jq -r '.corpus.skills_listed' "$SCORES" 2>/dev/null)
            # The scored fleet is what Claude Code resolves: project ∪ user, deduped
            # by directory name. Today project is a strict subset of user, but don't
            # assume it — count the union.
            ER_FLEET=$( { find "$KUN_ROOT/.claude/skills" "$HOME/.claude/skills" -mindepth 2 -maxdepth 2 -name 'SKILL.md' 2>/dev/null \
                | sed 's#/SKILL.md$##; s#.*/##'; } | sort -u | wc -l | tr -d ' ')
            [ "$EC_SCORED" = "$ER_FLEET" ] && check pass "dispatch scores" "$EC_SCORED skills scored" \
                || check warn "dispatch scores" "stale — scored=$EC_SCORED fleet=$ER_FLEET, re-run the bench"
        else
            check warn "dispatch scores" "no baseline yet — run the dispatch benchmark"
        fi
    fi
fi

# ── Repo skills hidden by a personal skill of the same name ──────
# A personal skill (~/.claude/skills) wins over a repo's own, silently: the repo's steps never run.
# An identical copy hides nothing. kun is skipped, because its skills are the source of the personal ones.
SHADOWED=""
for repo_skill in "$HOME"/*/.claude/skills/*/SKILL.md; do
    [ -f "$repo_skill" ] || continue
    shadow_repo="${repo_skill#"$HOME"/}"; shadow_repo="${shadow_repo%%/*}"
    [ -L "$HOME/$shadow_repo" ] && continue
    [ "$HOME/$shadow_repo" -ef "$KUN_ROOT" ] && continue
    shadow_name=$(basename "$(dirname "$repo_skill")")
    personal="$HOME/.claude/skills/$shadow_name/SKILL.md"
    [ -f "$personal" ] && ! cmp -s "$repo_skill" "$personal" && SHADOWED="$SHADOWED $shadow_repo/$shadow_name"
done
if [ -n "$SHADOWED" ]; then
    check warn "shadowed skills" "hidden by a personal skill of the same name, rename the repo's:$SHADOWED"
else
    check pass "shadowed skills" "none"
fi

# ── Build status line ────────────────────────────────────────────
if [ $ERRORS -gt 0 ]; then
    STATUS="❌ $ERRORS errors"
elif [ $WARNINGS -gt 0 ]; then
    STATUS="⚠️ $WARNINGS warnings"
else
    STATUS="✅ healthy"
fi

# ── JSON output (--json): same checks, machine-readable ──────────
if [ "$JSON_OUT" = 1 ]; then
    VERDICT="green"; [ $WARNINGS -gt 0 ] && VERDICT="warn"; [ $ERRORS -gt 0 ] && VERDICT="red"
    printf '%s' "$JSON_ROWS" | node -e '
const [verdict, errors, warnings] = process.argv.slice(1);
const checks = require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean).map((l) => l.split("\x1f"))
  .map(([status, name, detail = ""]) => ({ status, name, detail }));
console.log(JSON.stringify({ verdict, errors: Number(errors), warnings: Number(warnings), checks }));
' "$VERDICT" "$ERRORS" "$WARNINGS"
    exit 0
fi

# ── Output ───────────────────────────────────────────────────────
echo "$STATUS — $ROLE @ $HOSTNAME"
echo ""
echo "| | Check | Detail |"
echo "|---|-------|--------|"
echo -e "$CHECKS"

# ── Report to GitHub ─────────────────────────────────────────────
if [[ "$REPORT" == "--report" ]]; then
    if ! command -v gh &> /dev/null; then
        echo "gh CLI not installed — cannot report to GitHub"
        exit 1
    fi

    BODY="### $HOSTNAME — $ROLE
**Status**: $STATUS
**Time**: $TIMESTAMP
**OS**: $OS
**CLI**: $(claude --version 2>/dev/null | head -1 || echo 'N/A')

| | Check | Detail |
|---|-------|--------|
$(echo -e "$CHECKS")
$( [ -f "$HOME/.claude/state/aware.md" ] && printf '\n**Awareness** (aware.mjs):\n```\n%s\n```\n' "$(grep -E '^(Jobs|Machine|Spend today|Engine):' "$HOME/.claude/state/aware.md" | head -4)" )
---"

    # Find or create the health issue (label must exist before issue create).
    # On create, parse the issue number from the printed URL — re-listing
    # immediately after create races GitHub's eventually-consistent index.
    ISSUE_NUM=$(gh issue list --repo databayt/kun --label config-health --state open --json number -q '.[0].number' 2>/dev/null || echo "")

    if [ -z "$ISSUE_NUM" ]; then
        gh label create config-health --repo databayt/kun --force >/dev/null 2>&1 || true
        ISSUE_URL=$(gh issue create --repo databayt/kun \
            --title "Config Health Dashboard" \
            --label "config-health" \
            --body "$(cat <<'ISSUEBODY'
# Config Health Dashboard

Automated health reports from all team members' Claude Code configurations.

Each comment below is a health check from a team member's machine. Latest comment = latest status.

**Setup**: armed automatically by `setup.sh` / `setup.ps1` — the daily maintain heartbeat (`maintain.sh` / `maintain.ps1`) posts here weekly and immediately on RED
**Manual**: `bash ~/.claude/scripts/health.sh --report` (Windows: `health.ps1 -Report`)
ISSUEBODY
)" 2>/dev/null)
        ISSUE_NUM="${ISSUE_URL##*/}"
    fi

    if [ -n "$ISSUE_NUM" ]; then
        gh issue comment "$ISSUE_NUM" --repo databayt/kun --body "$BODY"
        echo "Reported to databayt/kun#$ISSUE_NUM"
    else
        echo "Could not find or create health issue"
        exit 1
    fi
fi
