// dispatch/windows.mjs — what the runner needs to know about Windows, and about being the script that was started.
// Pure or injectable, so the tests run on every system; .github/workflows/dispatch-windows.yml runs them on a real Windows.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Was this file started by node? `file://${argv[1]}` is never equal on Windows (file:///C:/…), so the script did nothing. */
export const isMain = (metaUrl, argv1 = process.argv[1]) => !!argv1 && metaUrl === pathToFileURL(argv1).href;

/** The folders a scheduled task's bare PATH may lack. */
export function windowsDirs(env = process.env, home = os.homedir()) {
  const p = path.win32;
  const files = env.ProgramFiles || "C:\\Program Files";
  return [p.join(home, ".local", "bin"), env.APPDATA && p.join(env.APPDATA, "npm"), env.LOCALAPPDATA && p.join(env.LOCALAPPDATA, "pnpm"),
    p.join(files, "nodejs"), p.join(files, "GitHub CLI"), p.join(files, "Git", "cmd"), p.join(files, "Git", "bin")].filter(Boolean);
}

/** Adds those folders to this process's PATH, once, so gh, node and claude are found by every child too. */
export function widenPath(env = process.env, platform = process.platform) {
  if (platform !== "win32") return;
  const have = (env.PATH || "").split(";").map((d) => d.toLowerCase());
  const more = windowsDirs(env).filter((d) => !have.includes(d.toLowerCase()));
  if (more.length) env.PATH = [env.PATH, ...more].filter(Boolean).join(";");
}

const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };

/** A program's file on Windows: `.exe`, then npm's `.cmd`, folder by folder. The bare name is a Unix script there. */
export function findWindows(bin, env = process.env, exists = isFile) {
  for (const d of (env.PATH || "").split(";").filter(Boolean)) for (const x of [".exe", ".cmd"]) {
    const f = path.join(d, bin + x);
    if (exists(f)) return f;
  }
  return null;
}

/** Git's bash. A bare `bash` on Windows can be the Linux subsystem's, which sees neither the folder nor node. */
export function bashOf(env = process.env, platform = process.platform, exists = isFile) {
  if (platform !== "win32") return "bash";
  const p = path.win32;
  const git = findWindows("git", env, exists);
  const roots = [git && p.dirname(p.dirname(git)), p.join(env.ProgramFiles || "C:\\Program Files", "Git"), env.LOCALAPPDATA && p.join(env.LOCALAPPDATA, "Programs", "Git")].filter(Boolean);
  return roots.map((r) => p.join(r, "bin", "bash.exe")).find((f) => exists(f)) || null;
}

/** How to start it without a shell. node refuses a .cmd, so npm's shim becomes the program it wraps; null = cannot. */
export function startOf(file, { node = process.execPath, read = (f) => fs.readFileSync(f, "utf8"), exists = isFile } = {}) {
  if (!/\.cmd$/i.test(file)) return { cmd: file, args: [] };
  let text = "";
  try { text = read(file); } catch { return null; }
  for (const m of text.matchAll(/"%(?:~dp0|dp0%)[\\/]?([^"%]+\.(?:js|cjs|mjs|exe))"/gi)) {
    const to = path.join(path.dirname(file), ...m[1].split(/[\\/]/));
    if (/[\\/]node\.exe$/i.test(to) || !exists(to)) continue;
    return /\.exe$/i.test(to) ? { cmd: to, args: [] } : { cmd: node, args: [to] };
  }
  return null;
}

/** Stops a run and everything it started. On Windows a kill reaches only the first process, so taskkill takes the tree. */
export function killTree(child, { platform = process.platform, run = spawnSync } = {}) {
  if (platform === "win32") { run("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); return; }
  child.kill("SIGTERM");
  setTimeout(() => child.kill("SIGKILL"), 5000).unref();
}

/** A key Kun saved in the Windows credential store, or null. Never printed. */
export function windowsSecret(name, { platform = process.platform, run = execFileSync } = {}) {
  if (platform !== "win32" || !/^(?:[A-Za-z0-9_-]{1,39}\/)?[A-Z0-9_]+$/.test(name)) return null; // a machine token is kept as <login>/NAME
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "lib", "credstore.ps1");
  try {
    return String(run("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "get", name], { encoding: "utf8", windowsHide: true, timeout: 30_000, stdio: ["ignore", "pipe", "ignore"] })).trim() || null;
  } catch { return null; }
}
