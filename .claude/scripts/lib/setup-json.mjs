#!/usr/bin/env node
// setup-json.mjs — the JSON work setup.sh and health.sh used python3 for, in Node (no dependencies).
// A Windows laptop has Node and Git Bash but often no python3, or a Microsoft Store alias that fails.
//
// Usage (every path is a plain argument; no `a:b` lists, which MSYS would rewrite to `a;b`):
//   setup-json.mjs uninstall <claude-dir> <manifest>
//   setup-json.mjs disabled  <disabled.json> <claude-dir>
//   setup-json.mjs prune     <kun-dir> <claude-dir> <manifest>
//   setup-json.mjs merge     <engine-settings> <settings.json>
//   setup-json.mjs mcp       <catalog> <out>   the MCP catalog as this computer can start it
//   setup-json.mjs valid     <file>            exit 0 if the file parses as JSON, else 1
//
// Output and exit codes match the python blocks they replace. Writes are temp file + rename and
// serialise like python's json.dump(indent=2): ASCII only, "\uXXXX" escapes, a trailing newline.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

// A UTF-8 BOM (Notepad, PowerShell 5) makes a plain JSON.parse fail.
export function readJson(file) {
  let text = fs.readFileSync(file, "utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return JSON.parse(text);
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function stringify(value) {
  const s = JSON.stringify(value, null, 2).replace(
    /[^\x20-\x7e\n]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
  return s + "\n";
}

export function writeAtomic(file, text) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

const isDir = (p) => {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
};
const isFile = (p) => {
  try { return fs.statSync(p).isFile(); } catch { return false; }
};
const isRealDir = (p) => {
  try { return fs.lstatSync(p).isDirectory(); } catch { return false; }
};
const rmDir = (p) => fs.rmSync(p, { recursive: true, force: true });

// ── uninstall: remove exactly what the manifest lists, then the manifest ──
export function uninstall(claude, manifestPath, out = console.log) {
  let m;
  try {
    m = readJson(manifestPath);
  } catch {
    out("ERR unreadable manifest");
    return 0;
  }
  if (!isObject(m)) throw new Error("manifest is not an object");
  // manifest key → [folder under ~/.claude, entries are folders]; rule_dirs are the domain-rule folders in rules/
  const targets = { skills: ["skills", true], agents: ["agents", false], workflows: ["workflows", false], rules: ["rules", false], rule_dirs: ["rules", true] };
  const safe = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
  const removed = [];
  for (const [key, [sub, dirKind]] of Object.entries(targets)) {
    for (const name of m[key] || []) {
      if (typeof name !== "string" || !safe.test(name)) continue;
      const target = path.join(claude, sub, name);
      if (dirKind && isRealDir(target)) {
        rmDir(target);
        removed.push(`${sub}/${name}`);
      } else if (!dirKind && isFile(target)) {
        fs.rmSync(target);
        removed.push(`${sub}/${name}`);
      }
    }
  }
  fs.rmSync(manifestPath);
  out(String(removed.length));
  for (const r of removed) out(r);
  return 0;
}

// ── disabled: take the control room's disabled/removed items out of ~/.claude ──
export function disabled(file, claude, out = console.log) {
  let ids;
  try {
    const data = readJson(file);
    ids = [...Object.keys(data.disabled || {}), ...(data.removed || [])];
  } catch {
    out("0");
    return 0;
  }
  const dirs = {
    skill: ["skills", (n) => n, true],
    agent: ["agents", (n) => `${n}.md`, false],
    rule: ["rules", (n) => `${n}.md`, false],
  };
  let count = 0;
  for (const ident of ids) {
    if (typeof ident !== "string" || !ident.includes(":")) continue;
    const i = ident.indexOf(":");
    const kind = ident.slice(0, i);
    const name = ident.slice(i + 1);
    if (!Object.hasOwn(dirs, kind) || !/^[a-z0-9-]+$/.test(name)) continue;
    const [sub, fmt, dirKind] = dirs[kind];
    const target = path.join(claude, sub, fmt(name));
    if (dirKind && isRealDir(target)) {
      rmDir(target);
      count++;
    } else if (!dirKind && isFile(target)) {
      fs.rmSync(target);
      count++;
    }
  }
  out(String(count));
  return 0;
}

// ── prune: drop manifest-listed items that left the source, then write the new manifest ──
function names(dir, kind) {
  if (!isDir(dir)) return [];
  const all = fs.readdirSync(dir);
  const list = kind === "dir" ? all.filter((d) => isDir(path.join(dir, d))) : all.filter((f) => f.endsWith(kind));
  return list.sort();
}

export function prune(kun, claude, manifestPath, out = console.log) {
  const src = {
    skills: names(path.join(kun, ".claude/skills"), "dir"),
    agents: names(path.join(kun, ".claude/agents"), ".md"),
    workflows: names(path.join(kun, ".claude/workflows"), ".js"),
    rules: names(path.join(kun, ".claude/rules-global"), ".md"),
    rule_dirs: names(path.join(kun, ".claude/rules-global"), "dir"),
  };
  const pruned = [];
  if (isFile(manifestPath)) {
    let old;
    try {
      old = readJson(manifestPath);
    } catch {
      old = {};
    }
    if (!isObject(old)) throw new Error("manifest is not an object");
    const targets = {
      skills: [path.join(claude, "skills"), true],
      agents: [path.join(claude, "agents"), false],
      workflows: [path.join(claude, "workflows"), false],
      rules: [path.join(claude, "rules"), false],
      rule_dirs: [path.join(claude, "rules"), true],
    };
    for (const [key, [base, dirKind]] of Object.entries(targets)) {
      for (const name of old[key] || []) {
        if (typeof name !== "string" || !/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(name)) continue; // never leave the base folder
        if (src[key].includes(name)) continue; // still shipped by the engine
        const target = path.join(base, name);
        if (dirKind && isDir(target)) {
          rmDir(target);
          pruned.push(`${path.basename(base)}/${name}`);
        } else if (!dirKind && isFile(target)) {
          fs.rmSync(target);
          pruned.push(`${path.basename(base)}/${name}`);
        }
      }
    }
  }
  const ts = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  writeAtomic(manifestPath, stringify({ schema: 1, ts, ...src }));
  out(String(pruned.length));
  for (const p of pruned) out(p);
  return 0;
}

// ── here: the engine files are authored on the owner's Mac and name its home folder ──
const OWNER_HOME = "/Users/abdout";
const OWNER_ONLY_ENV = ["GITHUB_USER"]; // who the owner is on GitHub, never who a teammate is

/** A copy of `value` with the owner's home folder turned into `home` (forward slashes, so bash and Node both read it). */
export function rehome(value, home) {
  const to = home.replaceAll("\\", "/");
  const walk = (v) =>
    typeof v === "string" ? v.replace(/\/Users\/abdout(?=\/|$)/g, () => to)
    : Array.isArray(v) ? v.map(walk)
    : isObject(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
    : v;
  return walk(value);
}

/** Git Bash itself, not System32's bash.exe (WSL), which cannot see these paths. */
function gitBash(env, exists) {
  const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA && `${env.LOCALAPPDATA}/Programs`].filter(Boolean);
  return roots.map((r) => `${r.replaceAll("\\", "/")}/Git/bin/bash.exe`).find(exists) ?? "bash";
}

/**
 * The catalog as this computer can start it. Windows cannot spawn a shell script or `npx` (a .cmd file) directly, and
 * the Kun app lives elsewhere than on a Mac. A server whose program is not on this computer is left out, not registered
 * broken. The owner's Mac gets the catalog unchanged.
 */
export function mcpHere(catalog, { platform = process.platform, home = os.homedir(), env = process.env, exists = fs.existsSync } = {}) {
  const out = rehome(catalog, home);
  if (platform === "darwin") return out;
  const win = platform === "win32";
  const app = win ? `${(env.LOCALAPPDATA ?? "").replaceAll("\\", "/")}/Kun/machine.exe` : "/usr/bin/machine";
  for (const [name, spec] of Object.entries(out.mcpServers ?? {})) {
    if (!spec.command) continue;
    const args = spec.args ?? [];
    if (spec.command.startsWith("/Applications/Kun.app/")) {
      if (exists(app)) spec.command = app;
      else delete out.mcpServers[name];
    } else if (/\/(filmcraft|photocraft|blender)\.sh$/.test(spec.command)) {
      delete out.mcpServers[name]; // their launchers start Mac apps
    } else if (win && spec.command.includes("/.claude/")) {
      spec.args = [spec.command, ...args];
      spec.command = gitBash(env, exists);
    } else if (win && spec.command === "npx") {
      spec.args = ["/c", "npx", ...args];
      spec.command = "cmd";
    }
  }
  return out;
}

export function mcp(srcPath, dstPath) {
  writeAtomic(dstPath, stringify(mcpHere(readJson(srcPath))));
  return 0;
}

// ── merge: engine keys win, the person's own top-level keys survive ──
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "").replace("T", "-");

/** The engine's settings as this computer gets them, before the person's own keys are added. */
export function engineSettings(srcPath, home = os.homedir()) {
  const s = rehome(readJson(srcPath), home);
  if (!isObject(s)) throw new Error("engine settings is not an object");
  if (home !== OWNER_HOME && isObject(s.env)) for (const k of OWNER_ONLY_ENV) delete s.env[k];
  return s;
}

export function merge(srcPath, dstPath, out = console.log, home = os.homedir()) {
  const merged = engineSettings(srcPath, home); // an unreadable engine file is a failure: the caller decides
  if (fs.existsSync(dstPath)) {
    let old;
    let readable = true;
    try {
      old = readJson(dstPath);
      if (!isObject(old)) readable = false;
    } catch {
      readable = false;
    }
    if (readable) {
      for (const [key, value] of Object.entries(old)) {
        if (!Object.hasOwn(merged, key)) merged[key] = value; // personal key: preserve
      }
    } else {
      // Unreadable old settings: the engine copy wins, but the old file is kept beside it first.
      let bak = `${dstPath}.bak-${stamp()}`;
      for (let n = 1; fs.existsSync(bak); n++) bak = `${dstPath}.bak-${stamp()}-${n}`;
      fs.copyFileSync(dstPath, bak);
      out(`backup ${bak}`);
    }
  }
  writeAtomic(dstPath, stringify(merged));
  return 0;
}

export function valid(file) {
  try {
    readJson(file);
    return 0;
  } catch {
    return 1;
  }
}

function main(argv) {
  const [cmd, ...a] = argv;
  const need = (n) => {
    if (a.length < n) {
      console.error(`setup-json: ${cmd} needs ${n} argument(s)`);
      process.exit(2);
    }
  };
  switch (cmd) {
    case "uninstall": need(2); return uninstall(a[0], a[1]);
    case "disabled": need(2); return disabled(a[0], a[1]);
    case "prune": need(3); return prune(a[0], a[1], a[2]);
    case "merge": need(2); return merge(a[0], a[1]);
    case "mcp": need(2); return mcp(a[0], a[1]);
    case "valid": need(1); return valid(a[0]);
    default:
      console.error("usage: setup-json.mjs uninstall|disabled|prune|merge|mcp|valid <args>");
      return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`setup-json: ${e.message}`);
    process.exitCode = 1;
  }
}
