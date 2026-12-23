import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { staleLock, takeLock, KUN_DIR, buildCommand, claudeRun, execAgent, installedAgents, loadEngine, matchIssue, which } from "./lib.mjs";
import { briefOf, choose, closed, loadConf, mine, today } from "./mine.mjs";
import { claudeArgs, parkedUntil, readResult } from "./claude-run.mjs";
import { findWindows, isMain, killTree, startOf, windowsSecret } from "./windows.mjs";

const win = process.platform === "win32";
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "kun own "));
const L = (...n) => n.map((name) => ({ name }));
const issue = (number, labels, o = {}) => ({ number, title: `t${number}`, body: 'A "quoted" line\nسطر عربي & %PATH%\n<!-- kun: task=x; repos=kun; -->', labels: L(...labels), author: { login: "boss" }, createdAt: `2026-12-0${number}T00:00:00Z`, repo: "databayt/kun", ...o });
const conf = { enabled: true, people: { ann: { login: "ann", per_day: 2, from: "08:00", to: "20:00", timeout_min: 1, turns: 5, secrets: [], vars: { CRM_PLACE: "https://crm.test" } } } };
const noon = () => new Date(2026, 11, 23, 12, 0);

function fakeGh(list, host) {
  const calls = [];
  const gh = (a, o = {}) => {
    calls.push({ a, input: o.input });
    if (a[0] === "issue" && a[1] === "list") return JSON.stringify(list);
    if (a[0] === "api" && /events$/.test(a[1])) return JSON.stringify([{ event: "labeled", id: 1, created_at: "2026-12-23T00:00:00Z", label: { name: `claimed:${host}` } }]);
    return "";
  };
  return { gh, calls };
}
const run = (list, o = {}) => {
  const stateDir = o.stateDir || tmp();
  const f = fakeGh(list, "pc");
  return mine({ gh: f.gh, me: "Ann", host: "pc", engine: {}, conf, repos: ["databayt/kun"], stateDir, now: noon, mayRun: () => true, cwdOf: () => stateDir, log: () => {}, ...o }).then((r) => ({ r, stateDir, ...f }));
};
const outOf = (spec) => JSON.parse(spec.env.KUN_RUN).dirs[0];

test("choose: the label, P0 first then the oldest, never a person's or another computer's", () => {
  const o = { label: "auto:ann", host: "pc", may: () => true };
  const list = [issue(1, ["P2"]), issue(2, ["auto:ann", "P2"]), issue(3, ["auto:ann", "P1"]), issue(4, ["auto:ann", "P0", "needs:human"]), issue(5, ["auto:ann", "P0", "claimed:mac"]), issue(6, ["auto:ann", "P0", "status:review"])];
  assert.equal(choose(list, o).number, 3);
  assert.equal(choose([issue(7, ["auto:ann", "claimed:pc"])], o).number, 7, "its own unfinished one is taken again");
  assert.equal(choose([issue(2, ["auto:ann"])], { ...o, may: () => false }), null);
});

test("closed: hours, the day's number, three failures; a new day starts at zero", () => {
  const w = conf.people.ann;
  assert.equal(closed(w, { runs: 0, failed: 0 }, noon()), null);
  assert.match(closed(w, { runs: 0, failed: 0 }, new Date(2026, 11, 23, 7, 59)), /outside/);
  assert.match(closed(w, { runs: 0, failed: 0 }, new Date(2026, 11, 23, 20, 0)), /outside/);
  assert.match(closed(w, { runs: 2, failed: 0 }, noon()), /today already/);
  assert.match(closed({ ...w, per_day: 9 }, { runs: 3, failed: 3 }, noon()), /failed today/);
  const f = path.join(tmp(), "mine.json");
  fs.writeFileSync(f, JSON.stringify({ day: "2026-12-22", runs: 2, failed: 1 }));
  assert.deepEqual(today(f, noon()), { day: "2026-12-23", runs: 0, failed: 0 });
});

test("a good run: the result stays on the computer, the issue waits for the person", async () => {
  const { r, calls, stateDir } = await run([issue(1, ["auto:ann"])], { exec: async (spec) => { fs.writeFileSync(path.join(outOf(spec), "kun-1.md"), "1. call"); return { code: 0, output: "SECRET NAME" }; } });
  assert.equal(r.ok, true);
  const said = calls.filter((c) => c.a[1] === "comment").map((c) => c.input).join();
  assert.match(said, /out\/kun-1\.md/);
  assert.doesNotMatch(said, /SECRET|kun own/, "no output and no path of this computer");
  const edit = calls.filter((c) => c.a[1] === "edit").at(-1).a.join(" ");
  assert.match(edit, /--remove-label auto:ann --remove-label claimed:pc --add-label status:review/);
  assert.ok(!calls.some((c) => c.a[1] === "close"));
  assert.equal(JSON.parse(fs.readFileSync(path.join(stateDir, "mine.json"), "utf8")).runs, 1);
});

test("no result file, or a crash, is not ready and counts as failed; the plan's limit gives the turn back", async () => {
  const a = await run([issue(1, ["auto:ann"])], { exec: async () => ({ code: 0, output: "" }) });
  assert.equal(a.r.ok, false);
  assert.match(a.calls.find((c) => c.a[1] === "comment").input, /no result file/);
  assert.ok(!a.calls.at(-1).a.includes("status:review"));
  assert.equal(JSON.parse(fs.readFileSync(path.join(a.stateDir, "mine.json"), "utf8")).failed, 1);
  const b = await run([issue(1, ["auto:ann"])], { exec: async () => ({ code: 75, output: "" }) });
  assert.equal(b.r.waits, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(b.stateDir, "mine.json"), "utf8")).runs, 0);
  assert.ok(!b.calls.some((c) => c.a[1] === "comment"));
});

test("nothing starts for somebody not named, when switched off, or on a look", async () => {
  const exec = async () => assert.fail("ran");
  assert.equal((await run([issue(1, ["auto:ann"])], { me: "bob", exec })).r, null);
  assert.equal((await run([issue(1, ["auto:ann"])], { conf: { ...conf, enabled: false }, exec })).r, null);
  const l = await run([issue(1, ["auto:ann"])], { look: true, exec });
  assert.equal(l.r.look, true);
  assert.ok(l.calls.every((c) => c.a[1] === "list"));
});

test("the shipped file: its people have a profile, and no Fable reaches a run", () => {
  const c = loadConf();
  for (const [gh, p] of Object.entries(c.people)) {
    const m = JSON.parse(fs.readFileSync(path.join(KUN_DIR, "machines", `${p.login}.json`), "utf8"));
    assert.equal(m.github, gh);
    assert.ok(p.per_day <= 5 && p.from < p.to);
  }
  assert.throws(() => claudeArgs({ model: "fable", mcp: "x" }), /unattended/);
  assert.ok(!claudeArgs({ mcp: "x" }).join(" ").includes("dangerously"));
  assert.match(briefOf(issue(1, []), { out: "/o.md", person: "ann" }), /Do not send anything[\s\S]*\/o\.md/);
});

test("windows: finds .exe before .cmd, and starts npm's shim without a shell", () => {
  const d = tmp();
  assert.equal(findWindows("claude", { PATH: d }), null);
  fs.writeFileSync(path.join(d, "claude"), "#!/bin/sh");
  assert.equal(findWindows("claude", { PATH: d }), null, "the bare name is a Unix script");
  const cmd = path.join(d, "claude.cmd");
  fs.mkdirSync(path.join(d, "node_modules", "c"), { recursive: true });
  fs.writeFileSync(path.join(d, "node_modules", "c", "cli.js"), "");
  fs.writeFileSync(cmd, '@ECHO off\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\n"%_prog%"  "%dp0%\\node_modules\\c\\cli.js" %*\r\n');
  assert.equal(findWindows("claude", { PATH: d }), cmd);
  assert.deepEqual(startOf(cmd, { node: "N" }), { cmd: "N", args: [path.join(d, "node_modules", "c", "cli.js")] });
  fs.writeFileSync(path.join(d, "claude.exe"), "");
  assert.match(findWindows("claude", { PATH: d }), /claude\.exe$/);
  assert.equal(startOf(path.join(d, "gone.cmd")), null);
});

test("windows: only claude, only tasks that name this computer, through claude-run with the brief on stdin", () => {
  assert.deepEqual(installedAgents(() => "x", "win32"), ["claude"]);
  const m = (labels) => matchIssue({ labels: L("dispatch", ...labels) }, { login: "Ann", installed: ["claude"], platform: "win32" });
  assert.equal(m([]), null);
  assert.equal(m(["machine:any"]), null);
  assert.deepEqual(m(["machine:ann"]), { agent: "claude" });
  const c = buildCommand("claude", { brief: "B", cwd: "/w", engine: { lanes: { build: { model: "sonnet", effort: "medium" } } }, platform: "win32" });
  assert.equal(c.input, "B");
  assert.deepEqual(JSON.parse(c.env.KUN_RUN), { model: "sonnet", effort: "medium" });
  assert.ok(!c.args.includes("--dangerously-skip-permissions"));
  const k = [];
  killTree({ pid: 7 }, { platform: "win32", run: (...a) => k.push(a) });
  assert.deepEqual(k[0].slice(0, 2), ["taskkill", ["/PID", "7", "/T", "/F"]]);
});

test("isMain: a path with a space counts", () => {
  const f = path.join(tmp(), "a b.mjs");
  assert.equal(isMain(pathToFileURL(f).href, f), true);
  assert.equal(isMain(pathToFileURL(f).href, `${f}x`), false);
});

test("readResult: ok, error, plan limit", () => {
  assert.equal(readResult(0, JSON.stringify({ result: "done", num_turns: 9 }), "").ok, true);
  assert.equal(readResult(0, "", "").ok, false);
  assert.equal(readResult(1, JSON.stringify({ is_error: true, result: "You've hit your weekly limit · resets 5pm" }), "").limited, true);
  assert.equal(readResult(0, JSON.stringify({ result: "the client hit your limit reached reset", num_turns: 9 }), "").limited, false);
  assert.equal(parkedUntil(Date.now(), path.join(tmp(), "none")), 0);
});

// The real chain: runner → claude-run → a stand-in for Claude, on whatever system this is.
test("end to end: quotes, line breaks and Arabic arrive whole; the ledger has the run", async () => {
  const home = tmp();
  const bin = path.join(home, "bin dir");
  fs.mkdirSync(bin);
  const script = path.join(bin, "fake.js");
  fs.writeFileSync(script, `const fs=require("fs");let t="";process.stdin.setEncoding("utf8").on("data",d=>t+=d).on("end",()=>{
    const a=process.argv.slice(2);const dir=a[a.indexOf("--add-dir")+1];
    fs.writeFileSync(require("path").join(dir,"kun-1.md"),t);fs.writeFileSync(require("path").join(dir,"seen.json"),JSON.stringify({a,mandate:process.env.KUN_MANDATE,key:process.env.ANTHROPIC_API_KEY||null,place:process.env.CRM_PLACE}));
    console.log(JSON.stringify({type:"result",result:"جاهز",num_turns:3,total_cost_usd:0.01}))})`);
  if (win) fs.writeFileSync(path.join(bin, "claude.cmd"), '@ECHO off\r\nnode "%~dp0\\fake.js" %*\r\n');
  else fs.writeFileSync(path.join(bin, "claude"), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  const stateDir = path.join(home, "state");
  const exec = (spec, ms) => execAgent({ ...spec, env: { ...spec.env, HOME: home, USERPROFILE: home, ANTHROPIC_API_KEY: "paid", KUN_CLAUDE_REAL: path.join(bin, "claude") } }, ms);
  const before = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${before}`;
  try {
    const { r } = await run([issue(1, ["auto:ann"])], { stateDir, cwdOf: () => home, exec, engine: loadEngine() });
    const log = fs.readFileSync(path.join(stateDir, "out", "kun-1.log"), "utf8");
    assert.equal(r.ok, true, log);
    assert.match(log, /جاهز/);
    assert.match(fs.readFileSync(path.join(stateDir, "out", "kun-1.md"), "utf8"), /A "quoted" line\nسطر عربي & %PATH%/);
    const seen = JSON.parse(fs.readFileSync(path.join(stateDir, "out", "seen.json"), "utf8"));
    assert.equal(seen.mandate, "1");
    assert.equal(seen.key, null, "never a paid key");
    assert.equal(seen.place, "https://crm.test", "the public settings arrive");
    assert.deepEqual(JSON.parse(seen.a[seen.a.indexOf("--settings") + 1]), { advisorModel: "sonnet" });
    assert.match(fs.readFileSync(path.join(home, ".claude", "logs", "runs.jsonl"), "utf8"), /"job":"own:kun#1","status":"ok"/);
  } finally { process.env.PATH = before; }
});

test("a run over its time is stopped, with everything it started", async () => {
  const d = tmp();
  const mark = path.join(d, "alive");
  const child = `setInterval(()=>require("fs").writeFileSync(${JSON.stringify(mark)},String(Date.now())),100)`;
  const parent = `require("child_process").spawn(process.execPath,["-e",${JSON.stringify(child)}],{stdio:"ignore"});${win ? "" : 'process.on("SIGTERM",()=>process.exit());'}setInterval(()=>{},1000)`;
  const r = await execAgent({ cmd: process.execPath, args: ["-e", parent], env: {}, cwd: d }, 1500);
  assert.equal(r.timedOut, true);
  if (!win) { spawnSync("pkill", ["-f", mark]); return; } // elsewhere the runner's own child passes the signal on
  await new Promise((ok) => setTimeout(ok, 500));
  const last = fs.readFileSync(mark, "utf8");
  await new Promise((ok) => setTimeout(ok, 700));
  assert.equal(fs.readFileSync(mark, "utf8"), last, "the grandchild is still alive");
});

test("windows: the scripts do something when started, and the key store answers", { skip: !win }, () => {
  const node = (...a) => spawnSync(process.execPath, a, { encoding: "utf8" });
  const s = node(path.join(KUN_DIR, ".claude/scripts/dispatch/install.mjs"), "status", "--json");
  assert.equal(JSON.parse(s.stdout).os, "windows");
  assert.equal(which("node") !== null, true);
  const store = path.join(KUN_DIR, ".claude/scripts/lib/credstore.ps1");
  const w = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", store, "set", "KUN_CI_PROBE"], { input: "probe-value", encoding: "utf8" });
  assert.equal(w.status, 0, w.stderr);
  assert.equal(windowsSecret("KUN_CI_PROBE"), "probe-value");
  assert.equal(windowsSecret("KUN_CI_NONE"), null);
});

test("a lock left by a power cut never blocks the next run, a live one does", () => {
  const now = 1e12, h = 3600_000;
  assert.equal(staleLock(now - 10 * 60_000, { now, uptime: 5 * 60, platform: "win32" }), true, "from before the start");
  assert.equal(staleLock(now - 10 * 60_000, { now, uptime: 9 * 3600, platform: "win32" }), false, "this run");
  assert.equal(staleLock(now - 3 * h, { now, uptime: 90 * 3600, platform: "win32" }), true, "fast startup keeps the uptime");
  assert.equal(staleLock(now - 3 * h, { now, uptime: 90 * 3600, platform: "darwin" }), false, "a long run on the Mac");
  const dir = tmp();
  const free = takeLock("claude", dir);
  assert.equal(takeLock("claude", dir), null);
  fs.utimesSync(path.join(dir, "claude.lock"), 1, 1); // the same live process number, but an old file
  assert.ok(takeLock("claude", dir));
  free();
});
