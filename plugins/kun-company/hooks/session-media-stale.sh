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

# A path as node can open it: Git Bash hands out /c/Users/x, node on Windows wants C:/Users/x.
wp() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
MANIFEST="$(wp "$MANIFEST")" PROJ="$(wp "$proj")" node - <<'JS' 2>/dev/null
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

try {
  const proj = process.env.PROJ;
  const repo = proj.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  const assets = JSON.parse(fs.readFileSync(process.env.MANIFEST, "utf8")).assets;
  if (!Array.isArray(assets)) throw new Error("no assets");

  const pairs = new Map();   // "block sha" -> {block, sha}; insertion order kept
  for (const a of assets) {
    if (a.repo === repo && a.sha) {
      if (!("block" in a)) throw new Error("asset without a block");
      const k = JSON.stringify([a.block, a.sha]);
      if (!pairs.has(k)) pairs.set(k, { block: a.block, sha: a.sha });
    }
  }
  if (!pairs.size) process.exit(0);

  let blocks;
  try { blocks = JSON.parse(fs.readFileSync(path.join(proj, ".claude", "blocks.json"), "utf8")).blocks || {}; } catch (e) { blocks = {}; }

  const stale = {};
  for (const { block, sha } of [...pairs.values()].slice(0, 20)) {
    const spec = blocks[block] && blocks[block].path ? [blocks[block].path] : [];
    const r = spawnSync("git", ["-C", proj, "log", "--oneline", sha + "..HEAD", "--", ...spec], { encoding: "utf8", timeout: 10000 });
    const n = r.status === 0 ? r.stdout.split(/\r\n|\r|\n/).filter((l) => l.trim()).length : 0;
    if (n) stale[block] = Math.max(stale[block] || 0, n);
  }

  const names = Object.keys(stale).sort();
  if (names.length) {
    const items = names.map((b) => b + " (" + stale[b] + " commits behind)").join(", ");
    console.log("🎬 Stale recordings for " + repo + ": " + items + " — say 'record <block>' to refresh " +
      "(detail: bash ~/.claude/scripts/record.sh stale " + repo + ")");
  }
} catch (e) {
  // an unreadable manifest or a malformed asset: stay silent, as always
}
JS

# Render caches (sim takes, media scratch) are kept for --direct-only re-renders; say so once they
# pass 2 GB — on this 16 GB / small-disk Mac they are what fills the drive. Purge is safe and quick.
cache_kb=$(du -sk "$HOME/.cache/shoot-sim" "$HOME/.cache/media" 2>/dev/null | awk '{s+=$1} END {print s+0}')
if [ "${cache_kb:-0}" -gt 2097152 ]; then
  echo "🧹 Media render caches hold $((cache_kb / 1048576)) GB — free them: bash ~/.claude/skills/edit/scripts/media.sh purge"
fi
exit 0
