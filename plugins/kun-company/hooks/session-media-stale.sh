#!/bin/bash
# SessionStart — stale-recording nudge (the iterate half of the /record loop).
# If the current repo has filed assets in the media library manifest
# (~/media/manifest.json) whose block source gained commits since
# capture, print a one-line nudge so the session knows a re-record is due.
# Silent and instant in every other case.
# Installed at ~/.claude/hooks/session-media-stale.sh; canonical copy in kun
# (.claude/hooks/ — setup.sh ships everything in that dir user-global).

[ -n "${KUN_HEADLESS:-}" ] && exit 0   # headless `claude -p` (kun-claude.sh): context hooks stay silent — nobody reads them, every token is paid
input=$(cat)
MANIFEST="${RECORD_LIBRARY:-$HOME/media}/manifest.json"
[ -f "$MANIFEST" ] || exit 0

proj="${CLAUDE_PROJECT_DIR:-$(printf '%s' "$input" | jq -r '.cwd // empty' 2>/dev/null)}"
[ -d "$proj/.git" ] || exit 0

MANIFEST="$MANIFEST" PROJ="$proj" python3 -I - <<'PY' 2>/dev/null
import json, os, subprocess, sys

proj = os.environ["PROJ"]
repo = os.path.basename(proj.rstrip("/"))
try:
    assets = json.load(open(os.environ["MANIFEST"]))["assets"]
except Exception:
    sys.exit(0)

pairs = {}
for a in assets:
    if a.get("repo") == repo and a.get("sha"):
        pairs.setdefault((a["block"], a["sha"]), 0)
        pairs[(a["block"], a["sha"])] += 1
if not pairs:
    sys.exit(0)

try:
    blocks = json.load(open(os.path.join(proj, ".claude", "blocks.json")))["blocks"]
except Exception:
    blocks = {}

stale = {}
for (block, sha), count in list(pairs.items())[:20]:
    spec = [blocks[block]["path"]] if block in blocks and blocks[block].get("path") else []
    try:
        r = subprocess.run(["git", "-C", proj, "log", "--oneline", f"{sha}..HEAD", "--"] + spec,
                           capture_output=True, text=True, timeout=10)
        n = len([l for l in r.stdout.splitlines() if l.strip()]) if r.returncode == 0 else 0
    except Exception:
        n = 0
    if n:
        stale[block] = max(stale.get(block, 0), n)

if stale:
    items = ", ".join(f"{b} ({n} commits behind)" for b, n in sorted(stale.items()))
    print(f"🎬 Stale recordings for {repo}: {items} — say 'record <block>' to refresh "
          f"(detail: bash ~/.claude/scripts/record.sh stale {repo})")
PY

# Render caches (sim takes, media scratch) are kept for --direct-only re-renders; say so once they
# pass 2 GB — on this 16 GB / small-disk Mac they are what fills the drive. Purge is safe and quick.
cache_kb=$(du -sk "$HOME/.cache/shoot-sim" "$HOME/.cache/media" 2>/dev/null | awk '{s+=$1} END {print s+0}')
if [ "${cache_kb:-0}" -gt 2097152 ]; then
  echo "🧹 Media render caches hold $((cache_kb / 1048576)) GB — free them: bash ~/.claude/skills/edit/scripts/media.sh purge"
fi
exit 0
