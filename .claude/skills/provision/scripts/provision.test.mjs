import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync, existsSync, readFileSync, mkdirSync, realpathSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { forbidden, healLineEndings, stepMeta, runnable, select } from "./provision.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "provision.mjs");
const FIXTURE = join(HERE, "../fixtures/readiness.json");

// fake kun-ready: passes a probe when file $T/<probe>.ok exists; "win"/"skipme" skip
function setup(okProbes = []) {
  // "/" on Windows too: the fixtures put this path into shell commands, where a backslash is an escape
  const d = mkdtempSync(join(tmpdir(), "prov-")).replaceAll("\\", "/");
  const fake = join(d, "fake-ready");
  writeFileSync(fake, `#!/bin/bash\n[ "$1" = skipme ] && { echo skipped; exit 2; }\n[ -f "${d}/$1.ok" ] && { echo "ok $1"; exit 0; }\necho "missing $1"; exit 1\n`);
  chmodSync(fake, 0o755);
  for (const p of okProbes) writeFileSync(join(d, p + ".ok"), "");
  return d;
}
function runP(d, argv, env = {}) {
  const r = spawnSync("node", [SCRIPT, "--catalog", FIXTURE, "--json", ...argv], {
    encoding: "utf8",
    env: { ...process.env, PROVISION_PROBE_CMD: join(d, "fake-ready"), PROVISION_STATE_DIR: join(d, "state"), RUNS_LEDGER: join(d, "runs.jsonl"), PROVISION_PLATFORM: "darwin", PROVISION_ONBOARD_CMD: "true", ...env },
  });
  const ev = r.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { ev, done: ev.at(-1), steps: ev.filter((e) => e.type === "step"), r };
}
const st = (steps, id) => steps.filter((s) => s.id === id).map((s) => s.status);

test("filtering by os, role and departments", () => {
  const d = setup();
  let { ev } = runP(d, ["--check"]);
  assert.equal(ev[0].total, 7); // win-tool excluded on darwin
  ({ ev } = runP(d, ["--check", "--role", "member"]));
  assert.equal(ev[0].total, 6); // engine-sync is engineer-only
  ({ ev } = runP(d, ["--check", "--departments", "mkan"]));
  assert.equal(ev[0].total, 6); // hogwarts-env excluded
  ({ ev } = runP(d, ["--check", "--only", "kun-repo"]));
  assert.equal(ev[0].total, 3); // + after deps: github-login, git-identity
});

test("select: a listed \"*\" matches every department and every role (as machine's Rust applies())", () => {
  const cat = {
    steps: [
      { id: "all", os: ["mac"], departments: ["*"], roles: ["*"] },
      { id: "tech", os: ["mac"], departments: ["tech"], roles: ["*"] },
      { id: "eng", os: ["mac"], departments: ["*"], roles: ["engineer"] },
      { id: "dep", os: ["mac"], departments: ["*"], roles: ["*"], after: ["all"] },
      { id: "win", os: ["windows"], departments: ["*"], roles: ["*"] },
    ],
  };
  const ids = (o) => select(cat, { os: "darwin", ...o }).map((s) => s.id);
  // the app's scope: departments + a role, always
  assert.deepEqual(ids({ departments: ["tech", "sales"], role: "engineer" }), ["all", "tech", "eng", "dep"]);
  assert.deepEqual(ids({ departments: ["sales"], role: "member" }), ["all", "dep"]);
  assert.deepEqual(ids({ departments: null, role: null }), ["all", "tech", "eng", "dep"]);
  // --only still pulls in its dependencies, nothing else
  assert.deepEqual(ids({ departments: ["sales"], role: "member", only: ["dep"] }), ["all", "dep"]);
});

test("a failed dependency blocks its dependents", () => {
  const d = setup(["gh-auth"]); // git-identity fails, github-login passes but is after it
  const { steps } = runP(d, ["--check"]);
  assert.deepEqual(st(steps, "git-identity"), ["fail"]);
  assert.deepEqual(st(steps, "github-login"), ["blocked"]);
  assert.deepEqual(st(steps, "kun-repo"), ["blocked"]);
});

test("human steps that fail are reported as human and count as failing", () => {
  const d = setup(["git-identity"]);
  const { steps, done } = runP(d, ["--check"]);
  assert.deepEqual(st(steps, "github-login"), ["human"]);
  assert.ok(done.human.includes("github-login"));
  assert.ok(done.failing.includes("github-login"));
});

test("percent math excludes skips", () => {
  const d = setup(["git-identity", "brew", "agent-code"]);
  const { done } = runP(d, ["--check", "--only", "git-identity,homebrew,agent-code"]);
  assert.equal(done.applicable, 3);
  assert.equal(done.passed, 3);
  assert.equal(done.percent, 100);
  const d2 = setup(["git-identity"]);
  const o = runP(d2, ["--check", "--only", "git-identity,homebrew"]);
  assert.equal(o.done.percent, 50);
});

test("fix then recheck -> fixed, and the step ends up passing", () => {
  const d = setup();
  const cat = JSON.parse(readFileSync(FIXTURE, "utf8"));
  cat.steps = cat.steps.filter((s) => s.id === "git-identity");
  cat.steps[0].fix.cmd = `touch ${d}/git-identity.ok`;
  const cp = join(d, "cat.json");
  writeFileSync(cp, JSON.stringify(cat));
  const r = spawnSync("node", [SCRIPT, "--catalog", cp, "--json", "--complete"], { encoding: "utf8", env: { ...process.env, PROVISION_PROBE_CMD: join(d, "fake-ready"), PROVISION_STATE_DIR: join(d, "state"), RUNS_LEDGER: join(d, "runs.jsonl"), PROVISION_PLATFORM: "darwin", PROVISION_ONBOARD_CMD: "true" } });
  const ev = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  const s = ev.filter((e) => e.type === "step" && e.id === "git-identity").map((e) => e.status);
  assert.deepEqual(s, ["fail", "fixing", "fixed", "pass"]);
  assert.equal(ev.at(-1).percent, 100);
  assert.ok(existsSync(join(d, "state/readiness.json")));
  assert.match(readFileSync(join(d, "runs.jsonl"), "utf8"), /"job": ?"provision"/);
});

test("no-progress stop: a fix that does nothing is tried once, passes capped", () => {
  const d = setup();
  const cat = JSON.parse(readFileSync(FIXTURE, "utf8"));
  cat.steps = cat.steps.filter((s) => s.id === "git-identity");
  cat.steps[0].fix.cmd = "true";
  const cp = join(d, "cat.json");
  writeFileSync(cp, JSON.stringify(cat));
  const r = spawnSync("node", [SCRIPT, "--catalog", cp, "--json", "--complete"], { encoding: "utf8", env: { ...process.env, PROVISION_PROBE_CMD: join(d, "fake-ready"), PROVISION_STATE_DIR: join(d, "state"), RUNS_LEDGER: join(d, "runs.jsonl"), PROVISION_PLATFORM: "darwin", PROVISION_ONBOARD_CMD: "true" } });
  const ev = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(ev.filter((e) => e.status === "fixing").length, 1);
  assert.equal(ev.filter((e) => e.type === "pass").length, 2);
  assert.equal(ev.at(-1).percent, 0);
});

test("guardrail refuses forbidden fixes and terminal fixes never run", () => {
  const d = setup();
  const cat = JSON.parse(readFileSync(FIXTURE, "utf8"));
  cat.steps = cat.steps.filter((s) => ["git-identity", "kun-repo"].includes(s.id));
  cat.steps[0].fix.cmd = `sudo touch ${d}/pwned`;
  cat.steps[1].after = [];
  cat.steps[1].fix = { kind: "terminal", cmd: `touch ${d}/terminal-ran` };
  const cp = join(d, "cat.json");
  writeFileSync(cp, JSON.stringify(cat));
  const r = spawnSync("node", [SCRIPT, "--catalog", cp, "--json", "--complete"], { encoding: "utf8", env: { ...process.env, PROVISION_PROBE_CMD: join(d, "fake-ready"), PROVISION_STATE_DIR: join(d, "state"), RUNS_LEDGER: join(d, "runs.jsonl"), PROVISION_PLATFORM: "darwin", PROVISION_ONBOARD_CMD: "true" } });
  const ev = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  const refused = ev.find((e) => e.id === "git-identity" && /refused/.test(e.detail));
  assert.ok(refused);
  assert.ok(!existsSync(join(d, "pwned")));
  assert.ok(!existsSync(join(d, "terminal-ran")));
  const k = ev.filter((e) => e.id === "kun-repo").at(-1);
  assert.equal(k.status, "fail");
  assert.match(k.detail, /fix:terminal/);
});

test("NDJSON shape and secret redaction", () => {
  const d = setup(["git-identity"]);
  const fake = join(d, "fake-ready");
  // Built from two parts: the plugin build's secret scan reads a whole literal as a real token.
  const token = "ghp_" + "abcdefghijklmnopqrstuvwxyz0123";
  writeFileSync(fake, `#!/bin/bash\necho "GITHUB_TOKEN=${token} leaked"\nexit 1\n`);
  const { ev, done } = runP(d, ["--check", "--only", "git-identity"]);
  assert.deepEqual(Object.keys(ev[0]), ["type", "mode", "catalogVersion", "total"]);
  assert.equal(ev[1].type, "pass");
  assert.deepEqual(Object.keys(ev.find((e) => e.type === "step")), ["type", "id", "stage", "status", "detail"]);
  assert.deepEqual(Object.keys(done), ["type", "percent", "passed", "applicable", "failing", "human"]);
  assert.ok(!JSON.stringify(ev).includes("ghp_abc"));
});

test("dry-run prints fixes without running them", () => {
  const d = setup();
  const cat = JSON.parse(readFileSync(FIXTURE, "utf8"));
  cat.steps = cat.steps.filter((s) => s.id === "git-identity");
  cat.steps[0].fix.cmd = `touch ${d}/ran`;
  const cp = join(d, "cat.json");
  writeFileSync(cp, JSON.stringify(cat));
  const r = spawnSync("node", [SCRIPT, "--catalog", cp, "--json", "--complete", "--dry-run"], { encoding: "utf8", env: { ...process.env, PROVISION_PROBE_CMD: join(d, "fake-ready"), PROVISION_STATE_DIR: join(d, "state"), RUNS_LEDGER: join(d, "runs.jsonl"), PROVISION_PLATFORM: "darwin", PROVISION_ONBOARD_CMD: "true" } });
  assert.match(r.stdout, /dry-run: touch/);
  assert.ok(!existsSync(join(d, "ran")));
});

// ── uninstall + opt-out ───────────────────────────────────────
// a temp catalog from the fixture: keep `ids`, then let `mutate` edit the kept steps
function runCat(d, ids, mutate, argv, env = {}) {
  const cat = JSON.parse(readFileSync(FIXTURE, "utf8"));
  cat.steps = cat.steps.filter((s) => ids.includes(s.id));
  mutate?.(Object.fromEntries(cat.steps.map((s) => [s.id, s])));
  const cp = join(d, "cat.json");
  writeFileSync(cp, JSON.stringify(cat));
  const r = spawnSync("node", [SCRIPT, "--catalog", cp, "--json", ...argv], {
    encoding: "utf8",
    env: { ...process.env, PROVISION_PROBE_CMD: join(d, "fake-ready"), PROVISION_STATE_DIR: join(d, "state"), RUNS_LEDGER: join(d, "runs.jsonl"), PROVISION_PLATFORM: "darwin", PROVISION_ONBOARD_CMD: "true", ...env },
  });
  const ev = r.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { ev, done: ev.at(-1), steps: ev.filter((e) => e.type === "step"), r };
}
const optoutOf = (d) => { try { return JSON.parse(readFileSync(join(d, "state/readiness-optout.json"), "utf8")).removed; } catch { return null; } };

test("--uninstall without --only is a usage error (exit 2)", () => {
  const d = setup();
  const r = spawnSync("node", [SCRIPT, "--catalog", FIXTURE, "--uninstall"], { encoding: "utf8", env: { ...process.env, PROVISION_STATE_DIR: join(d, "state"), RUNS_LEDGER: join(d, "runs.jsonl") } });
  assert.equal(r.status, 2);
  assert.match(r.stdout, /--only/);
});

test("uninstall --dry-run emits removing, runs nothing, records nothing", () => {
  const d = setup(["git-identity"]);
  const { steps, done, r } = runCat(d, ["git-identity"], (c) => { c["git-identity"].uninstall.cmd = `touch ${d}/ran`; }, ["--uninstall", "--only", "git-identity", "--dry-run"]);
  assert.equal(r.status, 0);
  assert.deepEqual(st(steps, "git-identity").slice(0, 1), ["removing"]);
  assert.match(steps[0].detail, /^dry-run: touch/);
  assert.equal(done.type, "done");
  assert.ok(!existsSync(join(d, "ran")));
  assert.ok(!existsSync(join(d, "state/readiness.json")));
  assert.equal(optoutOf(d), null);
});

test("a step that no uninstaller covers fails with 'no uninstaller'", () => {
  const d = setup(["gh-auth"]);
  const { steps } = runCat(d, ["git-identity", "github-login"], null, ["--uninstall", "--only", "github-login"]);
  const s = steps.find((e) => e.id === "github-login" && e.status === "fail" && e.detail === "no uninstaller");
  assert.ok(s);
});

test("an installed dependent blocks the uninstall", () => {
  const d = setup(["git-identity", "gh-auth"]);
  const { steps } = runCat(d, ["git-identity", "github-login"], (c) => { c["git-identity"].uninstall.cmd = `touch ${d}/ran`; }, ["--uninstall", "--only", "git-identity"]);
  const b = steps.find((e) => e.id === "git-identity" && e.status === "blocked");
  assert.ok(b);
  assert.equal(b.detail, "needed by: github-login");
  assert.ok(!existsSync(join(d, "ran")));
  assert.equal(optoutOf(d), null);
});

test("dependents inside the target set go first, then their dependency", () => {
  const d = setup(["git-identity", "gh-auth"]);
  const { steps } = runCat(d, ["git-identity", "github-login"], (c) => {
    c["git-identity"].uninstall.cmd = "true";
    c["github-login"].uninstall = { kind: "auto", cmd: "true" };
  }, ["--uninstall", "--only", "git-identity,github-login"]);
  const removed = steps.filter((e) => e.status === "removed").map((e) => e.id);
  assert.deepEqual(removed, ["github-login", "git-identity"]);
});

test("a keystone is handed off as human and never executed", () => {
  const d = setup(["brew"]);
  const { steps } = runCat(d, ["homebrew"], (c) => { c.homebrew.uninstall.cmd = `touch ${d}/keystone-ran`; }, ["--uninstall", "--only", "homebrew"]);
  const h = steps.find((e) => e.id === "homebrew" && e.status === "human" && e.detail.startsWith("touch "));
  assert.ok(h);
  assert.ok(!existsSync(join(d, "keystone-ran")));
  assert.ok("homebrew" in optoutOf(d));
});

test("a forbidden uninstall command is refused", () => {
  const d = setup(["git-identity"]);
  const { steps } = runCat(d, ["git-identity"], (c) => { c["git-identity"].uninstall.cmd = `sudo touch ${d}/pwned`; }, ["--uninstall", "--only", "git-identity"]);
  assert.ok(steps.some((e) => e.status === "fail" && /^refused: uninstall matches guardrail/.test(e.detail)));
  assert.ok(!existsSync(join(d, "pwned")));
  assert.equal(optoutOf(d), null);
});

test("a successful uninstall writes the opt-out; --check then skips it without moving the percent", () => {
  const d = setup(["git-identity", "brew"]);
  const mutate = (c) => { c["git-identity"].uninstall.cmd = `rm -f ${d}/git-identity.ok`; };
  const un = runCat(d, ["git-identity", "homebrew"], mutate, ["--uninstall", "--only", "git-identity"]);
  assert.deepEqual(un.steps.filter((e) => e.id === "git-identity").map((e) => e.status).slice(0, 2), ["removing", "removed"]);
  assert.ok("git-identity" in optoutOf(d));
  const state = JSON.parse(readFileSync(join(d, "state/readiness.json"), "utf8"));
  assert.deepEqual(state.removed, ["git-identity"]);
  assert.match(readFileSync(join(d, "runs.jsonl"), "utf8"), /"summary":"uninstall:/);
  const ck = runCat(d, ["git-identity", "homebrew"], mutate, ["--check"]);
  const gi = ck.steps.find((e) => e.id === "git-identity");
  assert.equal(gi.status, "skip");
  assert.equal(gi.detail, "removed by you");
  assert.equal(ck.done.applicable, 1);
  assert.equal(ck.done.percent, 100);
  assert.ok(!ck.done.failing.includes("git-identity"));
});

test("--complete leaves an opted-out step alone; --complete --only <id> reinstalls it", () => {
  const d = setup(["brew"]);
  const mutate = (c) => { c["git-identity"].fix.cmd = `touch ${d}/git-identity.ok`; };
  mkdirSync(join(d, "state"), { recursive: true });
  writeFileSync(join(d, "state/readiness-optout.json"), JSON.stringify({ removed: { "git-identity": new Date().toISOString() } }));
  const plain = runCat(d, ["git-identity", "homebrew"], mutate, ["--complete"]);
  assert.ok(!plain.steps.some((e) => e.id === "git-identity" && e.status === "fixing"));
  assert.ok(!existsSync(join(d, "git-identity.ok")));
  assert.ok("git-identity" in optoutOf(d));
  const again = runCat(d, ["git-identity", "homebrew"], mutate, ["--complete", "--only", "git-identity"]);
  assert.ok(again.steps.some((e) => e.id === "git-identity" && e.status === "fixed"));
  assert.ok(existsSync(join(d, "git-identity.ok")));
  assert.deepEqual(optoutOf(d), {});
});

test("an opt-out whose thing is back after 30 minutes is dropped; a fresh one reads 'removal in progress'", () => {
  const d = setup(["git-identity"]);
  mkdirSync(join(d, "state"), { recursive: true });
  const old = new Date(Date.now() - 31 * 60 * 1000).toISOString();
  writeFileSync(join(d, "state/readiness-optout.json"), JSON.stringify({ removed: { "git-identity": old } }));
  let ck = runCat(d, ["git-identity"], null, ["--check"]);
  assert.equal(ck.steps[0].status, "pass");
  assert.deepEqual(optoutOf(d), {});
  writeFileSync(join(d, "state/readiness-optout.json"), JSON.stringify({ removed: { "git-identity": new Date().toISOString() } }));
  ck = runCat(d, ["git-identity"], null, ["--check"]);
  assert.equal(ck.steps[0].status, "skip");
  assert.equal(ck.steps[0].detail, "removal in progress");
});

// ── the real catalog ──────────────────────────────────────────
test("catalog v2: every uninstall is well formed, auto ones pass the guardrail, keystones are terminal", () => {
  const cat = JSON.parse(readFileSync(join(HERE, "../../../machine/readiness.json"), "utf8"));
  assert.ok(cat.version >= 2);
  let n = 0;
  for (const s of cat.steps) {
    if (!s.uninstall) continue;
    n++;
    assert.ok(["auto", "terminal"].includes(s.uninstall.kind), `${s.id}: kind`);
    assert.ok(typeof s.uninstall.cmd === "string" && s.uninstall.cmd.trim(), `${s.id}: cmd`);
    if (s.uninstall.kind === "auto") {
      assert.equal(forbidden(s.uninstall.cmd), null, `${s.id}: auto uninstall hits the guardrail`);
      assert.ok(!/rm\s+-[a-z]*r/.test(s.uninstall.cmd), `${s.id}: auto uninstall must not rm -r`);
      assert.ok(!s.uninstall.keystone, `${s.id}: keystone must be terminal`);
    }
    if (s.uninstall.keystone) assert.equal(s.uninstall.kind, "terminal", `${s.id}: keystone kind`);
  }
  assert.ok(n > 30);
  for (const id of ["brew", "node", "repo.kun", "claude.cli"]) {
    const u = cat.steps.find((s) => s.id === id).uninstall;
    assert.equal(u.kind, "terminal", id);
    assert.equal(u.keystone, true, id);
  }
  assert.ok(!cat.steps.find((s) => s.id === "repos.dir").uninstall);
  const keystones = cat.steps.filter((s) => s.uninstall?.keystone).map((s) => s.id).sort();
  assert.deepEqual(keystones, ["brew", "claude.cli", "node", "repo.kun"]);
});

test("an --only run folds into the last full picture instead of replacing it", () => {
  const d = setup(["git-identity"]); // the rest fail
  const full = runP(d, ["--check"]);
  const part = runP(d, ["--check", "--only", "git-identity"]);
  assert.equal(part.ev[0].total, 1);
  assert.equal(part.done.applicable, full.done.applicable);
  assert.equal(part.done.percent, full.done.percent);
  assert.deepEqual(part.done.failing, full.done.failing);
  const state = JSON.parse(readFileSync(join(d, "state", "readiness.json"), "utf8"));
  assert.equal(state.steps.length, full.steps.length);
});

// ── step kinds ────────────────────────────────────────────────
function kindCatalog(d, steps) {
  const base = JSON.parse(readFileSync(FIXTURE, "utf8"));
  const mk = (id, extra) => ({ id, stage: "accounts", title: { ar: id, en: id }, os: ["darwin"], departments: [], roles: [], after: [], human: false, check: { probe: id, timeoutS: 10 }, ...extra });
  base.steps = steps.map(([id, extra]) => mk(id, extra));
  const cp = join(d, "kinds.json");
  writeFileSync(cp, JSON.stringify(base));
  return cp;
}
const G = { en: "what, why, next", ar: "ماذا ولماذا وما التالي" };

test("stepMeta: kind everywhere, payload and guide only on human", () => {
  const page = { id: "a", kind: "page", task: "github-device", guide: G, human: true };
  assert.deepEqual(stepMeta(page, "pass"), { kind: "page" });
  assert.deepEqual(stepMeta(page, "human"), { kind: "page", task: "github-device", guide: G });
  const req = { id: "b", kind: "request", request: { type: "crm.user", workspace: "mkan" }, guide: G };
  assert.deepEqual(stepMeta(req, "human").request, { type: "crm.user", workspace: "mkan" });
  assert.deepEqual(stepMeta({ id: "c" }, "human"), {}); // no kind: old shape
  const ssh = { id: "d", kind: "silent", fallback: { kind: "page", task: "github-device" }, guide: G };
  assert.deepEqual(stepMeta(ssh, "fail"), { kind: "silent" });
  assert.equal(stepMeta(ssh, "human").task, "github-device");
});

test("runnable: silent runs, page/request/person never, legacy auto still does", () => {
  assert.ok(runnable({ kind: "silent", human: false, fix: { kind: "auto", cmd: "x" } }));
  assert.ok(runnable({ kind: "silent", human: false, fix: { kind: "terminal", cmd: "x" } }));
  assert.ok(runnable({ human: false, fix: { kind: "auto", cmd: "x" } }));
  assert.ok(!runnable({ human: false, fix: { kind: "terminal", cmd: "x" } }));
  assert.ok(!runnable({ kind: "page", human: false, fix: { kind: "auto", cmd: "x" } }));
  assert.ok(!runnable({ kind: "person", human: true, fix: { kind: "auto", cmd: "x" } }));
});

test("--check reports page/request/person as human with kind, payload and guide", () => {
  const d = setup();
  const cp = kindCatalog(d, [
    ["p", { human: true, kind: "page", task: "github-device", guide: G, fix: { kind: "terminal", cmd: "gh auth login -w" } }],
    ["r", { human: true, kind: "request", request: { type: "gist.share" }, guide: G, fix: { kind: "request", message: "m" } }],
    ["q", { human: true, kind: "person", deeplink: "x-apple.systempreferences:a", guide: G, fix: { kind: "link", url: "u" } }],
    ["s", { human: false, kind: "silent", guide: G, fix: { kind: "auto", cmd: "true" } }],
  ]);
  const { steps, done } = runP(d, ["--check", "--catalog", cp]);
  const by = (id) => steps.find((e) => e.id === id);
  assert.equal(by("p").status, "human");
  assert.deepEqual([by("p").kind, by("p").task, by("p").guide.ar], ["page", "github-device", G.ar]);
  assert.deepEqual(by("r").request, { type: "gist.share" });
  assert.equal(by("q").deeplink, "x-apple.systempreferences:a");
  assert.equal(by("s").status, "fail");
  assert.equal(by("s").kind, "silent");
  assert.ok(!("guide" in by("s")));
  assert.deepEqual(done.human.sort(), ["p", "q", "r"]);
});

test("--complete runs the silent steps, leaves the person steps alone", () => {
  const d = setup();
  const cp = kindCatalog(d, [
    ["s", { kind: "silent", guide: G, fix: { kind: "terminal", cmd: `touch ${d}/s.ok` } }],
    ["p", { human: true, kind: "page", task: "claude-login", guide: G, fix: { kind: "auto", cmd: `touch ${d}/p.ran` } }],
  ]);
  const { steps } = runP(d, ["--complete", "--catalog", cp]);
  assert.deepEqual(st(steps, "s").slice(-3), ["fixing", "fixed", "pass"]);
  assert.ok(!existsSync(join(d, "p.ran")));
  assert.equal(st(steps, "p").at(-1), "human");
});

test("a silent step that still fails after its fix falls back to the person's kind", () => {
  const d = setup();
  const cp = kindCatalog(d, [
    ["ssh", { kind: "silent", guide: G, fallback: { kind: "page", task: "github-device" }, fix: { kind: "auto", cmd: "true" } }],
  ]);
  const { steps, done } = runP(d, ["--complete", "--catalog", cp]);
  const last = steps.filter((e) => e.id === "ssh").at(-1);
  assert.equal(last.status, "human");
  assert.equal(last.kind, "page");
  assert.equal(last.task, "github-device");
  assert.ok(done.human.includes("ssh"));
});

// A laptop's clone path can hold a space (C:\Users\Test User\kun). These run the real provision.mjs from a
// copy in such a folder, with no PROVISION_PROBE_CMD / PROVISION_ONBOARD_CMD, so the default paths are used.
function spacedRoot() {
  // realpath: provision.mjs only runs as main when argv[1] equals its resolved URL, and /var is a symlink on macOS
  const root = join(mkdtempSync(join(realpathSync(tmpdir()), "prov sp-")), "my kun");
  const w = (p, c, mode) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), c, { mode }); };
  w(".claude/skills/provision/scripts/provision.mjs", readFileSync(SCRIPT, "utf8"));
  // passes the "tool" probe once the marker exists
  w(".claude/scripts/kun-ready", `#!/bin/bash\nm="$(dirname "$0")/../../marker"\n[ -f "$m" ] && { echo "ok $1"; exit 0; }\necho "missing $1"; exit 1\n`, 0o755);
  // stands in for onboarding-mac.sh: leaves the marker and the flags it was given
  w(".claude/scripts/onboarding-mac.sh", `#!/bin/bash\necho "$*" > "$(dirname "$0")/../../marker"\n`, 0o755);
  w(".claude/machine/readiness.json", JSON.stringify({
    version: "t", stages: ["foundation"],
    steps: [{ id: "tool", stage: "foundation", title: { ar: "أداة", en: "Tool" }, os: ["darwin"], departments: [], roles: [], after: [], human: false, check: { probe: "tool", timeoutS: 10 }, fix: { kind: "auto", cmd: "true" } }],
  }));
  return root;
}
function runSpaced(root, argv) {
  const state = mkdtempSync(join(tmpdir(), "prov-st-"));
  const env = { ...process.env, PROVISION_STATE_DIR: state, RUNS_LEDGER: join(state, "runs.jsonl"), PROVISION_PLATFORM: "darwin" };
  delete env.PROVISION_PROBE_CMD; delete env.PROVISION_ONBOARD_CMD;
  const r = spawnSync("node", [join(root, ".claude/skills/provision/scripts/provision.mjs"), "--json", ...argv], { encoding: "utf8", env });
  return r.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.type === "step");
}

test("the probe runs kun-ready from a clone path with a space", () => {
  const root = spacedRoot();
  writeFileSync(join(root, "marker"), "");
  assert.equal(st(runSpaced(root, ["--check"]), "tool").at(-1), "pass");
});

test("the onboarding script runs from a clone path with a space, with its flags", () => {
  const root = spacedRoot();
  const steps = runSpaced(root, ["--complete"]);
  assert.equal(readFileSync(join(root, "marker"), "utf8").trim(), "--quiet --agents=none");
  assert.equal(st(steps, "tool").at(-1), "pass");
});

test("a clone checked out as CRLF before .gitattributes is healed to LF, and nothing looks changed to git", () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "prov-eol-"));
  const git = (...a) => {
    const r = spawnSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "core.autocrlf=false", "-c", "core.hooksPath=/dev/null", ...a], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const w = (p, c) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), c); };
  git("init", "-q");
  w(".claude/a b.sh", "#!/bin/bash\necho مرحبا\n");
  w(".claude/edited.sh", "one\n");
  w(".claude/x.png", "\x89PNG\0\r\n");
  git("add", "-A");
  git("commit", "-q", "-m", "before");
  // the old checkout: git itself writes CRLF and remembers those sizes
  for (const f of ["a b.sh", "edited.sh"]) unlinkSync(join(root, ".claude", f));
  git("-c", "core.autocrlf=true", "checkout", "--", ".claude");
  assert.equal(readFileSync(join(root, ".claude/a b.sh"), "utf8"), "#!/bin/bash\r\necho مرحبا\r\n");
  // then the pull that brings .gitattributes, and an edit the person made
  w(".gitattributes", "* text=auto eol=lf\n*.png binary\n");
  git("add", ".gitattributes");
  git("commit", "-q", "-m", "attributes");
  w(".claude/edited.sh", "one\r\nmine\r\n");
  // a locked index: nothing is left half done
  writeFileSync(join(root, ".git/index.lock"), "");
  assert.equal(healLineEndings(root), 0);
  assert.match(readFileSync(join(root, ".claude/a b.sh"), "utf8"), /\r\n/);
  unlinkSync(join(root, ".git/index.lock"));
  assert.equal(healLineEndings(root), 2);
  assert.equal(readFileSync(join(root, ".claude/a b.sh"), "utf8"), "#!/bin/bash\necho مرحبا\n");
  assert.equal(readFileSync(join(root, ".claude/edited.sh"), "utf8"), "one\nmine\n");
  assert.equal(readFileSync(join(root, ".claude/x.png"), "utf8"), "\x89PNG\0\r\n");
  assert.equal(git("status", "--short").trim(), "M .claude/edited.sh");
  assert.equal(healLineEndings(root), 0);
});
