#!/bin/bash
# Stop — block protocol guard.
# If this session changed 2+ code files inside a registered block (per
# .claude/blocks.json) without touching the block's records (README/ISSUE/
# CLAUDE.md) or its <block>.mdx docs, block the stop ONCE with the exact
# update list. stop_hook_active guards against loops; the touch log is
# cleared after a nudge so later turns aren't re-nagged for the same work.
# Threshold via BLOCK_GUARD_MIN_FILES (default 2) — single-file quick fixes pass.
# Installed at ~/.claude/hooks/block-guard.sh; canonical copy in kun.

# Headless `claude -p` (kun-claude.sh) is exempt: an unattended run has no one to read the
# nudge and would pay a turn for it. Since 2026-11-14 most active repos carry a blocks.json,
# so without this every sprint-runner pass would be stopped once.
[ -n "${KUN_HEADLESS:-}" ] && exit 0

export HOOK_INPUT="$(cat)"
# The touch log is written by block-touch.sh from bash, under bash's /tmp. In Git Bash that is not
# the /tmp node sees, so hand node the folder in a form it can open (cygpath -m when it exists).
if command -v cygpath >/dev/null 2>&1; then BLOCK_TOUCH_TMP="$(cygpath -m /tmp)"; else BLOCK_TOUCH_TMP=/tmp; fi
export BLOCK_TOUCH_TMP

node - <<'JS'
const fs = require("fs");
const path = require("path");

// Truthiness as the original had it: null, false, 0, "", [] and {} are all false.
const truthy = (x) => !(x == null || x === false || x === 0 || x === "" ||
  (Array.isArray(x) && !x.length) || (typeof x === "object" && !Array.isArray(x) && !Object.keys(x).length));
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };

// Paths: a Windows path may arrive as C:\Users\x or, from Git Bash, as /c/Users/x. nat() gives node a
// path it can open; key() gives one form to compare on (slashes forward, case folded on Windows).
const win = process.platform === "win32";
const nat = (p) => (win && /^\/[a-zA-Z](\/|$)/.test(p) ? p[1].toUpperCase() + ":" + (p.slice(2) || "/") : p);
const slash = (p) => (win ? nat(p).replace(/\\/g, "/") : p);
const key = (p) => (win ? slash(p).toLowerCase() : p);
const join = (a, b) => (a.endsWith("/") || a.endsWith("\\") ? a : a + "/") + b;
const base = (p) => slash(p).split("/").pop();

const data = JSON.parse(process.env.HOOK_INPUT || "{}");
if (data.stop_hook_active) process.exit(0);

const proj = process.env.CLAUDE_PROJECT_DIR || data.cwd || "";
const regPath = proj ? path.join(nat(proj), ".claude", "blocks.json") : "";
const sid = "session_id" in data ? (data.session_id === null ? "None" : String(data.session_id)) : "default";
const logPath = (process.env.BLOCK_TOUCH_TMP || "/tmp") + "/claude-block-touch-" + sid + ".log";
if (!(proj && isFile(regPath) && isFile(logPath))) process.exit(0);

const touched = fs.readFileSync(logPath, "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
if (!touched.length) process.exit(0);

const registry = JSON.parse(fs.readFileSync(regPath, "utf8"));
const blocks = registry.blocks || {};
// Light protocol (blocks.json → protocol: "light"): the repo has not adopted block records,
// so only a block that already HAS records is held to keeping them current.
const light = registry.protocol === "light";
const minFiles = parseInt(process.env.BLOCK_GUARD_MIN_FILES ?? "2", 10);
if (Number.isNaN(minFiles)) throw new Error("BLOCK_GUARD_MIN_FILES is not a number");
const RECORDS = ["README.md", "ISSUE.md", "CLAUDE.md"];
const touchedKeys = new Set(touched.map(key));

// Attribute each touched file to the DEEPEST matching block only, so work in
// school-dashboard/timetable/ doesn't also charge the parent school-dashboard.
function owner(p) {
  let best = null;
  for (const [n, b] of Object.entries(blocks)) {
    if (key(p).startsWith(key(join(proj, b.path)) + "/")) {
      if (best === null || b.path.length > blocks[best].path.length) best = n;
    }
  }
  return best;
}

const byBlock = new Map();
for (const t of touched) {
  const n = owner(t);
  if (n !== null) { if (!byBlock.has(n)) byBlock.set(n, []); byBlock.get(n).push(t); }
}

const violations = [];
for (const [name, files] of byBlock) {
  const b = blocks[name];
  if (light && !truthy(b.context)) continue;
  const code = files.filter((t) => !RECORDS.includes(base(t)));
  if (code.length < minFiles) continue;
  const recordsUpdated = files.some((t) => RECORDS.includes(base(t)));
  const docsUpdated = (b.docs || []).some((d) => touchedKeys.has(key(join(proj, d))));
  if (!(recordsUpdated || docsUpdated)) {
    const need = (truthy(b.context) ? b.context : ["README.md"]).map((f) => b.path + "/" + f);
    need.push(...(b.docs || []));
    violations.push([name, code.length, need]);
  }
}

if (violations.length) {
  fs.writeFileSync(logPath, "");  // one nudge per batch of work
  const lines = violations.map(([name, n, need]) =>
    "- '" + name + "' (" + n + " code files changed): update " + need.join(", ") + "; then comment/close the related " +
    'GitHub issue (gh issue list --search "' + name + '")');
  const reason =
    "Block protocol: this session changed code in registered block(s) without " +
    "updating their records or docs. Before finishing, do the post-work updates " +
    "(or state explicitly why the change is too trivial to document):\n" + lines.join("\n");
  console.log(JSON.stringify({ decision: "block", reason }));
}
process.exit(0);
JS
