import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { plan, install, uninstall, status, plist, systemdService, systemdTimer, schtasksCreateArgs, windowsWrapper, LABEL, TASK_NAME } from "./install.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "kun-inst-"));
// A fake run that records every call; `codes` maps "cmd arg arg" prefixes to exit codes.
const fake = (codes = {}) => {
  const calls = [];
  const run = (cmd, args) => { calls.push([cmd, ...args]); const k = [cmd, ...args].join(" "); const hit = Object.keys(codes).find((p) => k.startsWith(p)); return { code: hit ? codes[hit] : 0, out: "" }; };
  return { calls, run };
};
const base = (platform, home) => ({ platform, home, kunDir: path.join(home, "my kun"), node: "/usr/bin/node", uid: 501 });

test("mac: install --load boots out then bootstraps, in that order", () => {
  const home = tmp(); const f = fake(); const lines = [];
  const r = install({ ...base("darwin", home), load: true, run: f.run, log: (l) => lines.push(l) });
  const file = path.join(home, "Library/LaunchAgents", LABEL + ".plist");
  assert.deepEqual(f.calls, [["launchctl", "bootout", "gui/501/" + LABEL], ["launchctl", "bootstrap", "gui/501", file]]);
  assert.ok(fs.existsSync(file));
  assert.match(fs.readFileSync(file, "utf8"), /my kun/, "path with a space survives");
  assert.match(lines.join("\n"), /permissions bypassed/);
  assert.equal(r.file, file);
});

test("mac: a bootout that fails (not loaded yet) is fine, a failed bootstrap throws", () => {
  const home = tmp();
  install({ ...base("darwin", home), load: true, run: fake({ "launchctl bootout": 3 }).run });
  assert.throws(() => install({ ...base("darwin", home), load: true, run: fake({ "launchctl bootstrap": 5 }).run }), /bootstrap/);
});

test("mac: uninstall boots out and removes the plist", () => {
  const home = tmp(); const f = fake();
  install({ ...base("darwin", home), run: f.run });
  const file = path.join(home, "Library/LaunchAgents", LABEL + ".plist");
  uninstall({ ...base("darwin", home), run: f.run });
  assert.deepEqual(f.calls, [["launchctl", "bootout", "gui/501/" + LABEL]]);
  assert.equal(fs.existsSync(file), false);
});

test("mac: status reads the file and launchctl print", () => {
  const home = tmp();
  const o = base("darwin", home);
  assert.deepEqual(status({ ...o, run: fake({ "launchctl print": 113 }).run }), { os: "mac", supported: true, installed: false, loaded: false, label: LABEL, interval: 120 });
  install({ ...o, run: fake().run });
  const f = fake();
  assert.deepEqual(status({ ...o, run: f.run }), { os: "mac", supported: true, installed: true, loaded: true, label: LABEL, interval: 120 });
  assert.deepEqual(f.calls, [["launchctl", "print", "gui/501/" + LABEL]]);
});

test("linux: install --load reloads then enables the timer now", () => {
  const home = tmp(); const f = fake();
  install({ ...base("linux", home), load: true, run: f.run });
  assert.deepEqual(f.calls, [["systemctl", "--user", "daemon-reload"], ["systemctl", "--user", "enable", "--now", "kun-dispatch.timer"]]);
  const ud = path.join(home, ".config/systemd/user");
  assert.match(fs.readFileSync(path.join(ud, "kun-dispatch.service"), "utf8"), /ExecStart=\/usr\/bin\/node "[^"]*my kun[^"]*runner\.mjs"/);
  assert.match(fs.readFileSync(path.join(ud, "kun-dispatch.service"), "utf8"), /Environment="KUN_DIR=[^"]*my kun"/);
});

test("linux: uninstall disables, removes both files, reloads", () => {
  const home = tmp(); const f = fake();
  install({ ...base("linux", home), run: f.run });
  uninstall({ ...base("linux", home), run: f.run });
  assert.deepEqual(f.calls, [["systemctl", "--user", "disable", "--now", "kun-dispatch.timer"], ["systemctl", "--user", "daemon-reload"]]);
  const ud = path.join(home, ".config/systemd/user");
  assert.equal(fs.existsSync(path.join(ud, "kun-dispatch.timer")), false);
  assert.equal(fs.existsSync(path.join(ud, "kun-dispatch.service")), false);
});

test("linux: status is installed by file, loaded by is-enabled", () => {
  const home = tmp(); const o = base("linux", home);
  assert.equal(status({ ...o, run: fake({ systemctl: 1 }).run }).installed, false);
  install({ ...o, run: fake().run });
  const s = status({ ...o, run: fake({ systemctl: 1 }).run });
  assert.equal(s.installed, true); assert.equal(s.loaded, false);
  assert.equal(status({ ...o, run: fake().run }).loaded, true);
});

test("windows: install --load is one schtasks /Create, with a path that has a space", () => {
  const home = tmp(); const f = fake();
  install({ ...base("win32", home), load: true, run: f.run });
  assert.equal(f.calls.length, 1);
  const [cmd, ...args] = f.calls[0];
  assert.equal(cmd, "schtasks");
  assert.deepEqual(args.slice(0, 3), ["/Create", "/TN", TASK_NAME]);
  assert.equal(args[3], "/TR");
  assert.match(args[4], /^conhost\.exe --headless ".*runner\.cmd"$/);
  assert.deepEqual(args.slice(5), ["/SC", "MINUTE", "/MO", "2", "/IT", "/RL", "LIMITED", "/F"]);
  assert.ok(!args.includes("/RP") && !args.includes("/RU"), "no stored password");
  const cmdFile = fs.readFileSync(path.join(home, ".kun", "dispatch", "runner.cmd"), "utf8");
  assert.match(cmdFile, /set "KUN_DIR=[^"]*my kun"/);
});

test("windows: uninstall deletes the task, status queries it", () => {
  const home = tmp(); const o = base("win32", home); const f = fake();
  uninstall({ ...o, run: f.run });
  assert.deepEqual(f.calls, [["schtasks", "/Delete", "/TN", TASK_NAME, "/F"]]);
  const g = fake({ schtasks: 1 });
  assert.deepEqual(status({ ...o, run: g.run }), { os: "windows", supported: true, installed: false, loaded: false, label: LABEL, interval: 120 });
  assert.deepEqual(g.calls, [["schtasks", "/Query", "/TN", TASK_NAME]]);
  assert.equal(status({ ...o, run: fake().run }).loaded, true);
});

test("dry-run runs nothing and writes nothing", () => {
  for (const platform of ["darwin", "linux", "win32"]) {
    const home = tmp(); const f = fake(); const lines = [];
    install({ ...base(platform, home), load: true, dryRun: true, run: f.run, log: (l) => lines.push(l) });
    uninstall({ ...base(platform, home), dryRun: true, run: f.run, log: (l) => lines.push(l) });
    assert.equal(f.calls.length, 0, platform);
    assert.deepEqual(fs.readdirSync(home), [], platform);
    assert.ok(lines.some((l) => l.startsWith("would run")), platform);
  }
});

test("no load flag: the file is written and nothing is run", () => {
  for (const platform of ["darwin", "linux", "win32"]) {
    const home = tmp(); const f = fake();
    const r = install({ ...base(platform, home), run: f.run });
    assert.equal(f.calls.length, 0, platform);
    assert.ok(fs.existsSync(r.file), platform);
  }
});

test("unsupported platform reports supported:false", () => {
  assert.equal(status({ platform: "freebsd", home: tmp(), run: fake().run }).supported, false);
});

test("rendered units keep their shape for plain paths", () => {
  const o = { node: "/n", runner: "/k/r.mjs", log: "/l", kunDir: "/k", home: "/h" };
  assert.match(plist(o), /<key>StartInterval<\/key><integer>120<\/integer>/);
  assert.equal(systemdService(o), "[Unit]\nDescription=kun dispatch runner\n[Service]\nType=oneshot\nEnvironment=KUN_DIR=/k\nExecStart=/n /k/r.mjs\nStandardOutput=append:/l\nStandardError=append:/l\n");
  assert.equal(systemdTimer({ interval: 120 }), "[Unit]\nDescription=kun dispatch every 120s\n[Timer]\nOnBootSec=60\nOnUnitActiveSec=120\n[Install]\nWantedBy=timers.target\n");
  assert.equal(schtasksCreateArgs({ wrapper: "C:\\a b\\r.cmd", interval: 120 })[4], 'conhost.exe --headless "C:\\a b\\r.cmd"');
  assert.match(windowsWrapper({ node: "n", runner: "r", log: "l", kunDir: "k" }), /^@echo off/);
});

test("windows: a path that could change the .cmd is refused", () => {
  for (const bad of ['C:\\k"un', "C:\\100%\\kun", "C:\\kun\nrem"]) assert.throws(() => windowsWrapper({ node: "n", runner: "r", log: "l", kunDir: bad }), /quote, a percent/);
});
