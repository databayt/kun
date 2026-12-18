// Proved work: a task with a scope and a check runs on the free pool in its own copy of the repo and comes back as a patch
// for review (databayt/kun#427). The worker here is a stand-in script; no model is called.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { KUN_DIR, buildBody, buildCommand, parseBrief, proofGuard } from "./lib.mjs";
import { runTask } from "./runner.mjs";
import { send } from "./send.mjs";

const CHECK = `node -e "process.exit(0)"`;

test("scope and check survive the trip through the issue body, quotes included", () => {
  const { brief, cfg } = parseBrief(buildBody("do it", { repo: "kun", scope: "a.mjs,b/", check: CHECK }));
  assert.deepEqual([brief, cfg.scope, cfg.check, cfg.repo], ["do it", "a.mjs,b/", CHECK, "kun"]);
  assert.equal(parseBrief('x\n```yaml\nmodel: "sonnet"\n```').cfg.model, "sonnet");
});

test("only fcc takes proved work, and only with both halves", () => {
  assert.equal(proofGuard({ agent: "codex" }), null);
  assert.equal(proofGuard({ agent: "fcc", scope: "a", check: "b" }), null);
  assert.match(proofGuard({ agent: "fcc", scope: "a" }), /go together/);
  assert.match(proofGuard({ agent: "claude", scope: "a", check: "b" }), /run on fcc/);
  const c = buildCommand("fcc", { brief: "--odd brief", cwd: "/w", scope: "a", check: "b" });
  assert.match(c.cmd, /kun-free-work\.sh$/);
  if (process.platform !== "win32") fs.accessSync(c.cmd, fs.constants.X_OK); // the runner starts it directly
  assert.deepEqual(c.args, ["--copy", "--scope", "a", "--check", "b", "--", "--odd brief"]);
  assert.match(buildCommand("fcc", { brief: "x", cwd: "/w" }).cmd, /kun-free\.sh$/);
});

test("send: a scope and a check go to fcc by default; half a pair creates nothing", () => {
  const calls = [];
  const gh = (a) => (calls.push(a), "https://github.com/databayt/kun/issues/1\n");
  send(["tidy it", "--scope", "a", "--check", "true"], gh, { engine: {}, known: new Set() });
  const made = calls.find((a) => a[0] === "issue" && a[1] === "create");
  assert.ok(made.includes("to:fcc") && /scope: a\ncheck: true/.test(made[made.indexOf("--body") + 1]));
  calls.length = 0;
  assert.throws(() => send(["tidy it", "--scope", "a"], gh, { engine: {}, known: new Set() }), /go together/);
  assert.equal(calls.length, 0);
});

test("a proved task waits for review, open; a failed one is marked failed", async () => {
  for (const [code, label] of [[0, "status:review"], [1, "failed"]]) {
    const calls = [];
    await runTask((a) => (calls.push(a), ""), { number: 7, labels: [], body: buildBody("go", { cwd: os.tmpdir(), scope: "a", check: "true" }) }, "fcc", { host: "h", engine: {}, exec: async () => ({ code, output: "x", timedOut: false }) });
    assert.ok(calls.some((a) => a[1] === "edit" && a.includes(label)), label);
    assert.ok(!calls.some((a) => a[1] === "close"));
  }
});

/** A small repo with a half-done edit in it, and a worker that runs `does`. */
function world(does) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proof-"));
  const repo = path.join(dir, "shop");
  fs.mkdirSync(repo);
  const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null", ...a], { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  fs.writeFileSync(path.join(repo, "a.txt"), "old\n");
  fs.writeFileSync(path.join(repo, ".gitignore"), ".env\n");
  git("add", "-A"); git("commit", "-qm", "one");
  fs.writeFileSync(path.join(repo, "a.txt"), "old\nhalf done by someone else\n");
  fs.writeFileSync(path.join(repo, ".env"), "SECRET=1\n");
  const worker = path.join(dir, "worker.sh");
  fs.writeFileSync(worker, `#!/bin/bash\n${does}\n`, { mode: 0o755 });
  const run = (...args) => {
    const r = spawnSync("bash", [path.join(KUN_DIR, ".claude/bin/kun-free-work.sh"), "--copy", "--scope", "new.txt", ...args, "brief"], { cwd: repo, encoding: "utf8", env: { ...process.env, KUN_CLAUDE_WRAPPER: worker, KUN_FREE_WORK_DIR: path.join(dir, "work") } });
    return { code: r.status, out: r.stdout + r.stderr, left: fs.readdirSync(path.join(dir, "work")) };
  };
  return { repo, git, run, dir, worker };
}

test("copy: the work comes back as a patch that applies, and the tree it came from is untouched", () => {
  const w = world("[ ! -e .env ] && grep -q half a.txt && exit 9; [ -e .env ] && exit 8; echo made > new.txt");
  const before = w.git("status", "--porcelain");
  const r = w.run("--check", "test -f new.txt");
  assert.equal(r.code, 0, r.out);
  assert.equal(w.git("status", "--porcelain"), before);
  assert.equal(r.left.length, 1); // the patch; the clone is gone
  assert.match(r.out, /git apply --3way/);
  assert.doesNotMatch(r.out, /already passed/);
  w.git("apply", path.join(path.dirname(w.repo), "work", r.left[0]));
  assert.equal(fs.readFileSync(path.join(w.repo, "new.txt"), "utf8"), "made\n");
});

test("copy: a failed check, a change outside the scope and no change at all are never a success", () => {
  assert.equal(world("echo made > new.txt").run("--check", "false").code, 1);
  const stray = world("echo made > new.txt; echo x > stray.txt").run("--check", "true");
  assert.equal(stray.code, 3);
  assert.match(stray.out, /OUTSIDE --scope[\s\S]*stray\.txt/);
  assert.equal(stray.left.length, 1); // the patch alone: a clone can be gigabytes
  const idle = world(":").run("--check", "true");
  assert.equal(idle.code, 1);
  assert.match(idle.out, /already passed before[\s\S]*changed nothing/);
});

test("copy --with: an uncommitted test goes in and stays out of the patch; a secret file is refused", () => {
  const w = world("grep -q want want.txt && echo made > new.txt");
  fs.writeFileSync(path.join(w.repo, "want.txt"), "want\n");
  const r = w.run("--with", "want.txt", "--check", "test -f new.txt");
  assert.equal(r.code, 0, r.out);
  const patch = fs.readFileSync(path.join(path.dirname(w.repo), "work", r.left[0]), "utf8");
  assert.ok(/new\.txt/.test(patch) && !/want\.txt/.test(patch));
  assert.equal(w.run("--with", ".env", "--check", "true").code, 64);
});

test("copy --seed: the test fails first, comes back in the patch, and a check that already passes is refused", () => {
  const w = world("echo made > new.txt");
  const seed = fs.mkdtempSync(path.join(os.tmpdir(), "seed-"));
  fs.mkdirSync(path.join(seed, "t")); fs.writeFileSync(path.join(seed, "t/x.test.sh"), "test -f new.txt\n");
  const r = w.run("--seed", seed, "--check", "sh t/x.test.sh");
  assert.equal(r.code, 0, r.out);
  const patch = fs.readFileSync(path.join(w.dir, "work", r.left[0]), "utf8");
  assert.ok(/new\.txt/.test(patch) && /x\.test\.sh/.test(patch));
  const no = world("echo made > new.txt").run("--seed", seed, "--check", "true");
  assert.equal(no.code, 65);
  assert.deepEqual(no.left, []);
});

test("copy --seed: a worker that rewrites the test is caught", () => {
  const w = world("echo made > new.txt; echo true > t.test.sh");
  const seed = fs.mkdtempSync(path.join(os.tmpdir(), "seed-"));
  fs.writeFileSync(path.join(seed, "t.test.sh"), "test -f nothing\n");
  assert.equal(w.run("--seed", seed, "--check", "sh t.test.sh").code, 3);
});

test("copy: stopped halfway, the worker dies too, the patch stays and the copy goes", async () => {
  const w = world(`echo half > new.txt; echo $$ > "$KFW_PID"; sleep 60`);
  const work = path.join(w.dir, "work"), pidFile = path.join(w.dir, "pid");
  const child = spawn("bash", [path.join(KUN_DIR, ".claude/bin/kun-free-work.sh"), "--copy", "--scope", "new.txt", "brief"], { cwd: w.repo, stdio: "ignore", env: { ...process.env, KUN_CLAUDE_WRAPPER: w.worker, KUN_FREE_WORK_DIR: work, KFW_PID: pidFile } });
  const until = async (f) => { for (let i = 0; i < 100; i++) { if (f()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
  assert.ok(await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, "utf8").trim()));
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  child.kill("SIGTERM");
  assert.equal(await new Promise((r) => child.on("close", r)), 143);
  assert.ok(await until(() => fs.readdirSync(work).length === 1), "only the patch is left");
  assert.match(fs.readFileSync(path.join(work, fs.readdirSync(work)[0]), "utf8"), /\+half/);
  assert.throws(() => process.kill(pid, 0), "the worker is gone");
});
