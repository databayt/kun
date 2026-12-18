#!/usr/bin/env bash
# media-guard.sh — PreToolUse(Bash): keep media binaries out of git, in every repo.
#
# WHY: product repos ship as `git archive HEAD`, so every committed video rides in every build
# and in history forever — hogwarts carried a 20.5 MB story.mp4 and mkan a 40 MB unreferenced
# hero video before they moved to cdn.databayt.org. Media belongs on the CDN (media.sh publish:
# hashed, immutable keys + a committed manifest), never in the tree. Thmanyah fonts are licensed
# for local use only — committing them is redistribution.
#
# BLOCKS a `git add` / `git commit` that would put into the index:
#   · any video (mp4 mov webm mkv m4v avi), any size
#   · an image or audio file over 2 MiB (png jpg jpeg webp avif gif heic tif tiff wav mp3 m4a aac flac)
#   · any thmanyah* font file
# PDFs are exempt (the curriculum textbooks). Override deliberately: MEDIA_GUARD_ALLOW=1 git commit …
#
# Speaks the PreToolUse JSON protocol on stdout (permissionDecision: deny). Silent and fast for every
# other Bash call. Canonical source: kun/.claude/hooks/ → ~/.claude/hooks/ via setup.sh.
set -uo pipefail
json="$(cat)"
case "$json" in *"git"*) ;; *) exit 0 ;; esac
command -v node >/dev/null || exit 0
exec node - "$json" <<'JS'
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const payload = JSON.parse(process.argv[2] || "{}");
const cmd = (payload.tool_input || {}).command || "";
if (!/\bgit\b[^;&|]*\b(add|commit)\b/.test(cmd) || cmd.includes("MEDIA_GUARD_ALLOW=1")) process.exit(0);

const VIDEO = new Set(["mp4", "mov", "webm", "mkv", "m4v", "avi"]);
const HEAVY = new Set(["png", "jpg", "jpeg", "webp", "avif", "gif", "heic", "tif", "tiff", "wav", "mp3", "m4a", "aac", "flac"]);
const LIMIT = 2 * 1024 * 1024;

// Paths: a Windows path may arrive as C:\Users\x or, from Git Bash, as /c/Users/x. node:path copes with
// the first; nat() turns the second into the first, and asks Git Bash where its own folders (/tmp, /usr) are.
// On macOS and Linux nat() changes nothing.
const win = process.platform === "win32";
const nat = (p) => {
  if (!win || !/^\/(?!\/)/.test(p)) return p;
  if (/^\/[a-zA-Z](\/|$)/.test(p)) return p[1].toUpperCase() + ":" + (p.slice(2) || "/");
  const r = spawnSync("cygpath", ["-m", p], { encoding: "utf8" });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : p;
};
const expand = (p) => (p === "~" || /^~[\\/]/.test(p) ? os.homedir() + p.slice(1) : p);
const joinNorm = (base, p) => path.resolve(nat(base), nat(expand(p)));

// POSIX shlex.split: quotes, backslashes; an unterminated quote or a trailing backslash throws.
function shlex(str) {
  const out = [];
  let tok = "", quoted = false, st = " ", esc = "a";
  for (const c of str) {
    if (st === " " || st === "a") {
      if (" \t\r\n".includes(c)) { if (tok || quoted) { out.push(tok); tok = ""; quoted = false; } st = " "; }
      else if (c === "\\") { esc = "a"; st = "\\"; }
      else if (c === "'" || c === '"') { quoted = true; st = c; }
      else { tok += c; st = "a"; }
    } else if (st === "'" || st === '"') {
      if (c === st) st = "a";
      else if (st === '"' && c === "\\") { esc = '"'; st = "\\"; }
      else tok += c;
    } else {
      if (esc === '"' && c !== "\\" && c !== '"') tok += "\\";
      tok += c; st = esc;
    }
  }
  if (st === "'" || st === '"' || st === "\\") throw new Error("unterminated");
  if (tok || quoted) out.push(tok);
  return out;
}

const cwd = payload.cwd || process.cwd();

function git(d, ...a) {
  const r = spawnSync("git", ["-C", d, ...a], { encoding: "utf8", maxBuffer: 1 << 28 });
  return r.status === 0 ? r.stdout.split(/\r\n|\r|\n/).filter(Boolean) : [];
}

const hits = [];
let here = nat(cwd);
for (const seg of cmd.split(/&&|\|\||;/)) {
  let tok;
  try { tok = shlex(seg); } catch (e) { continue; }
  if (tok[0] === "cd" && tok.length > 1) { here = joinNorm(here, tok[1]); continue; }
  if (!tok.includes("git")) continue;
  tok = tok.slice(tok.indexOf("git") + 1);
  let repo = here;
  while (tok[0] === "-C" && tok.length > 1) { repo = joinNorm(repo, tok[1]); tok = tok.slice(2); }
  if (!tok.length || (tok[0] !== "add" && tok[0] !== "commit")) continue;
  const sub = tok[0], rest = tok.slice(1);
  let specs = rest.filter((t) => !t.startsWith("-"));
  let files;
  if (sub === "commit") {
    // message values are not pathspecs: only what follows `--` or bare paths after flags
    specs = rest.includes("--") ? rest.slice(rest.indexOf("--") + 1) : [];
    files = new Set(git(repo, "diff", "--cached", "--name-only", "--diff-filter=AM"));
    if (rest.includes("-a") || rest.includes("--all")) for (const f of git(repo, "ls-files", "--modified")) files.add(f);
    if (specs.length) for (const f of git(repo, "ls-files", "--modified", "--others", "--exclude-standard", "--", ...specs)) files.add(f);
  } else {
    if (rest.some((t) => ["-A", "--all", "-u", "--update"].includes(t)) && !specs.length) specs = ["."];
    files = new Set(specs.length ? git(repo, "ls-files", "--modified", "--others", "--exclude-standard", "--", ...specs) : []);
  }
  const top = git(repo, "rev-parse", "--show-toplevel")[0] || repo;
  for (const f of [...files].sort()) {
    const p = path.join(nat(top), f);
    let st;
    try { st = fs.statSync(p); } catch (e) { continue; }
    if (!st.isFile()) continue;
    const ext = f.includes(".") ? f.slice(f.lastIndexOf(".") + 1).toLowerCase() : "";
    const size = st.size;
    if (VIDEO.has(ext)) hits.push(f + " — video (" + (size / 1e6).toFixed(1) + " MB)");
    else if (HEAVY.has(ext) && size > LIMIT) hits.push(f + " — " + ext + " " + (size / 1e6).toFixed(1) + " MB > 2 MiB");
    else if (f.toLowerCase().includes("thmanyah") && ["ttf", "otf", "woff", "woff2"].includes(ext)) hits.push(f + " — Thmanyah font (licensed for local use only)");
  }
}

if (hits.length) {
  const reason = "media-guard: these would land in git —\n  " + hits.slice(0, 12).join("\n  ") +
    "\nPublish media to the CDN instead (media.sh publish → clean CDN URL + manifest) " +
    "and keep fonts in ~/Library/Fonts. Deliberate exception: prefix MEDIA_GUARD_ALLOW=1.";
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
}
JS
