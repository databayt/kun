#!/usr/bin/env node
// Installs, switches on, switches off and reports on the dispatch runner, on macOS, Linux and Windows.
//   node install.mjs                       write the unit file only (what older callers expect); never loads it
//   node install.mjs install [--load] [--dry-run]
//   node install.mjs uninstall [--dry-run]
//   node install.mjs status [--json]
//
// Command syntax, checked 2026-11-30:
//   macOS:   `man launchctl` (bootstrap | bootout domain-target [service-path | service-target]); domain gui/<uid>.
//   Linux:   https://www.freedesktop.org/software/systemd/man/latest/systemctl.html (--user, daemon-reload, enable --now, disable --now, is-enabled)
//   Windows: https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/schtasks-create
//            (/sc minute /mo n, /it = only while the user is logged on, /rl limited, /f overwrite) and
//            https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/schtasks-delete and schtasks-query.
//
// Every call that touches the system goes through ONE function, run(cmd, args). It never uses a shell,
// so a path with a space is just one argument, and a test can hand in a fake and read the exact commands.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { KUN_DIR } from "./lib.mjs";
import { isMain } from "./windows.mjs";

export const LABEL = "com.databayt.dispatch-runner";
export const TASK_NAME = "Kun dispatch runner";
const TIMER = "kun-dispatch.timer";
const SERVICE = "kun-dispatch.service";

export function plist({ node, runner, log, kunDir, home, interval = 120 }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${node}</string><string>${runner}</string></array>
  <key>StartInterval</key><integer>${interval}</integer>
  <key>RunAtLoad</key><true/>
  <key>AbandonProcessGroup</key><true/>
  <key>WorkingDirectory</key><string>${kunDir}</string>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>${home}/.local/bin:${home}/.opencode/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
    <key>KUN_DIR</key><string>${kunDir}</string>
  </dict>
  <key>StandardOutPath</key><string>${log}</string>
  <key>StandardErrorPath</key><string>${log}</string>
</dict></plist>
`;
}

// systemd splits ExecStart on spaces, so a path with one needs quotes. A plain path stays as it always was.
const q = (s) => (/\s/.test(s) ? `"${s}"` : s);

export function systemdService({ node, runner, log, kunDir }) {
  const env = /\s/.test(kunDir) ? `"KUN_DIR=${kunDir}"` : `KUN_DIR=${kunDir}`;
  return `[Unit]\nDescription=kun dispatch runner\n[Service]\nType=oneshot\nEnvironment=${env}\nExecStart=${q(node)} ${q(runner)}\nStandardOutput=append:${log}\nStandardError=append:${log}\n`;
}

export function systemdTimer({ interval = 120 }) {
  return `[Unit]\nDescription=kun dispatch every ${interval}s\n[Timer]\nOnBootSec=60\nOnUnitActiveSec=${interval}\n[Install]\nWantedBy=timers.target\n`;
}

// schtasks /TR takes one string and cannot set an environment variable, so the task runs a small .cmd
// that sets KUN_DIR and appends to the log. It is written next to the log, under ~/.kun/dispatch.
export function windowsWrapper({ node, runner, log, kunDir }) {
  // These go inside quotes in a .cmd file: a quote, a percent sign or a line break in a path would change the command.
  for (const v of [node, runner, log, kunDir]) if (/["%\r\n]/.test(String(v))) throw new Error("dispatch install: a path holds a quote, a percent sign or a line break");
  return `@echo off\r\nset "KUN_DIR=${kunDir}"\r\n"${node}" "${runner}" >> "${log}" 2>&1\r\n`;
}

// No /ru and no /rp: the task belongs to the current user and stores no password, and /it makes it run
// only while that user is logged on. conhost --headless: without it a black window opens on their screen
// at every pass. The quotes inside /tr are the ones schtasks needs for a path with spaces.
export function schtasksCreateArgs({ wrapper, interval = 120 }) {
  return ["/Create", "/TN", TASK_NAME, "/TR", `conhost.exe --headless "${wrapper}"`, "/SC", "MINUTE", "/MO", String(Math.max(1, Math.ceil(interval / 60))), "/IT", "/RL", "LIMITED", "/F"];
}

// A Homebrew Cellar path carries the version (node@24/24.22.3_1) and dies on the next bump, so the
// plist pins a stable symlink when one resolves to a working node, else process.execPath.
export function stableNode({ candidates = ["/opt/homebrew/bin/node", "/usr/local/bin/node"], execPath = process.execPath, ok = (p) => { try { fs.accessSync(p, fs.constants.X_OK); return /node/.test(path.basename(fs.realpathSync(p))); } catch { return false; } } } = {}) {
  for (const c of candidates) if (!c.includes("/Cellar/") && ok(c)) return c;
  return execPath;
}

export function osName(platform = process.platform) {
  return platform === "darwin" ? "mac" : platform === "linux" ? "linux" : platform === "win32" ? "windows" : platform;
}

// The default run: no shell, never throws, hands back the exit code so the caller decides what a failure means.
export function defaultRun(cmd, args) {
  try {
    return { code: 0, out: String(execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true })) };
  } catch (e) {
    return { code: typeof e.status === "number" ? e.status : 1, out: String(e.stdout || "") + String(e.stderr || "") };
  }
}

// Everything the three verbs would do on one platform, as data: files to write, files to remove and
// the commands, in order. "soft" commands may fail (booting out something that is not loaded).
export function plan({ platform = process.platform, home = os.homedir(), kunDir = KUN_DIR, node = stableNode(), interval = 120, uid = typeof process.getuid === "function" ? process.getuid() : 0 } = {}) {
  const dir = path.join(home, ".kun", "dispatch");
  const log = path.join(dir, "runner.log");
  const runner = path.join(kunDir, ".claude/scripts/dispatch/runner.mjs");
  const base = { os: osName(platform), label: LABEL, interval, dir, log, runner };
  if (platform === "darwin") {
    const file = path.join(home, "Library/LaunchAgents", `${LABEL}.plist`);
    const domain = `gui/${uid}`;
    return { ...base, supported: true, file, files: [{ path: file, content: plist({ node, runner, log, kunDir, home, interval }) }], remove: [file],
      load: [{ cmd: "launchctl", args: ["bootout", `${domain}/${LABEL}`], soft: true }, { cmd: "launchctl", args: ["bootstrap", domain, file] }],
      unload: [{ cmd: "launchctl", args: ["bootout", `${domain}/${LABEL}`], soft: true }],
      probe: { cmd: "launchctl", args: ["print", `${domain}/${LABEL}`] },
      start: `launchctl bootstrap ${domain} ${file}`, stop: `launchctl bootout ${domain}/${LABEL}` };
  }
  if (platform === "linux") {
    const ud = path.join(home, ".config/systemd/user");
    const service = path.join(ud, SERVICE);
    const timer = path.join(ud, TIMER);
    return { ...base, supported: true, file: timer, files: [{ path: service, content: systemdService({ node, runner, log, kunDir }) }, { path: timer, content: systemdTimer({ interval }) }], remove: [timer, service],
      load: [{ cmd: "systemctl", args: ["--user", "daemon-reload"] }, { cmd: "systemctl", args: ["--user", "enable", "--now", TIMER] }],
      unload: [{ cmd: "systemctl", args: ["--user", "disable", "--now", TIMER], soft: true }],
      afterRemove: [{ cmd: "systemctl", args: ["--user", "daemon-reload"], soft: true }],
      probe: { cmd: "systemctl", args: ["--user", "is-enabled", TIMER] },
      start: "systemctl --user daemon-reload && systemctl --user enable --now " + TIMER, stop: "systemctl --user disable --now " + TIMER };
  }
  if (platform === "win32") {
    const wrapper = path.join(dir, "runner.cmd");
    return { ...base, supported: true, file: wrapper, files: [{ path: wrapper, content: windowsWrapper({ node, runner, log, kunDir }) }], remove: [wrapper],
      load: [{ cmd: "schtasks", args: schtasksCreateArgs({ wrapper, interval }) }],
      unload: [{ cmd: "schtasks", args: ["/Delete", "/TN", TASK_NAME, "/F"], soft: true }],
      probe: { cmd: "schtasks", args: ["/Query", "/TN", TASK_NAME] },
      // On Windows the task is the install: no task, nothing to run.
      taskIsInstall: true,
      start: `schtasks /Create /TN "${TASK_NAME}" ...`, stop: `schtasks /Delete /TN "${TASK_NAME}" /F` };
  }
  return { ...base, supported: false, files: [], remove: [], load: [], unload: [] };
}

export function status(opts = {}) {
  const { run = defaultRun, exists = fs.existsSync } = opts;
  const p = plan(opts);
  const out = { os: p.os, supported: p.supported, installed: false, loaded: false, label: LABEL, interval: p.interval };
  if (!p.supported) return out;
  const probe = run(p.probe.cmd, p.probe.args).code === 0;
  if (p.taskIsInstall) { out.installed = probe; out.loaded = probe; return out; }
  out.installed = exists(p.file);
  out.loaded = probe;
  return out;
}

function writeAll(p, fsx) {
  fsx.mkdirSync(p.dir, { recursive: true });
  for (const f of p.files) { fsx.mkdirSync(path.dirname(f.path), { recursive: true }); fsx.writeFileSync(f.path, f.content); }
}

const fmt = (c) => [c.cmd, ...c.args.map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a))].join(" ");

export const LOAD_NOTICE = (p) => `This switches on the dispatch runner: every ${p.interval} seconds it takes tasks labelled for this machine from GitHub and runs them unattended${p.os === "windows" ? "" : ", with permissions bypassed"}. Switch it off with: node install.mjs uninstall (${p.stop}).`;

// install({load, dryRun}): write the files; with load, also start it. Returns the plan plus what happened.
export function install({ load = false, dryRun = false, run = defaultRun, fsx = fs, log = () => {}, ...opts } = {}) {
  const p = plan(opts);
  if (!p.supported) throw new Error(`dispatch install: ${p.os} is not supported`);
  const cmds = load ? p.load : [];
  if (dryRun) {
    for (const f of p.files) log(`would write ${f.path}`);
    for (const c of cmds) log(`would run ${fmt(c)}`);
    return { ...p, dryRun: true, ran: [] };
  }
  writeAll(p, fsx);
  const ran = [];
  for (const c of cmds) {
    const r = run(c.cmd, c.args);
    ran.push({ ...c, code: r.code });
    if (r.code !== 0 && !c.soft) throw new Error(`${fmt(c)} failed (${r.code}): ${String(r.out || "").trim()}`);
  }
  if (load) log(LOAD_NOTICE(p));
  return { ...p, ran };
}

export function uninstall({ dryRun = false, run = defaultRun, fsx = fs, log = () => {}, ...opts } = {}) {
  const p = plan(opts);
  if (!p.supported) throw new Error(`dispatch uninstall: ${p.os} is not supported`);
  const after = p.afterRemove || [];
  if (dryRun) {
    for (const c of p.unload) log(`would run ${fmt(c)}`);
    for (const f of p.remove) log(`would remove ${f}`);
    for (const c of after) log(`would run ${fmt(c)}`);
    return { ...p, dryRun: true, ran: [] };
  }
  const ran = [];
  const go = (c) => { const r = run(c.cmd, c.args); ran.push({ ...c, code: r.code }); };
  p.unload.forEach(go);
  for (const f of p.remove) fsx.rmSync(f, { force: true });
  after.forEach(go);
  return { ...p, ran };
}

if (isMain(import.meta.url)) {
  const [verb, ...flags] = process.argv.slice(2);
  const has = (f) => flags.includes(f);
  const say = (s) => console.log(s);
  try {
    if (verb === "status") {
      const s = status();
      say(has("--json") ? JSON.stringify(s) : `${s.os}: ${s.installed ? "installed" : "not installed"}, ${s.loaded ? "loaded" : "not loaded"}`);
    } else if (verb === "install") {
      const r = install({ load: has("--load"), dryRun: has("--dry-run"), log: say });
      if (!r.dryRun) say(`wrote ${r.file}${has("--load") ? "" : `\nnot loaded. To start it, run:\n  ${r.start}\nTo stop:\n  ${r.stop}`}`);
    } else if (verb === "uninstall") {
      const r = uninstall({ dryRun: has("--dry-run"), log: say });
      if (!r.dryRun) say("dispatch runner switched off and removed");
    } else if (!verb) {
      // The old call: write the file, never load it.
      const r = install();
      say(`wrote ${r.file}\nnot loaded. To start it, run:\n  ${r.start}\nTo stop:\n  ${r.stop}`);
    } else {
      console.error("usage: install.mjs [status [--json] | install [--load] [--dry-run] | uninstall [--dry-run]]");
      process.exit(2);
    }
  } catch (e) { console.error(e.message); process.exit(1); }
}
