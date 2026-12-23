import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { matchIssue, billingGuard, formatComment, claim, parseBrief, buildBody, takeLock, buildCommand, issueHome, busRepos, loadProfile, loadKnownRepos, authorMayRun, clearAuthorCache, privateBrief, briefFor, PRIVATE_NOTE } from "./lib.mjs";
import { runTask, pass } from "./runner.mjs";
import { send } from "./send.mjs";
import { pinDataPolicy } from "../lib/data-policy.mjs";

pinDataPolicy(false); // the rules of the closed switch; the open one has its own test

const L = (...n) => n.map((name) => ({ name }));

test("brief yaml block parses", () => {
  const { brief, cfg } = parseBrief("do it\n\n```yaml\nrepo: hogwarts\ntimeout_min: 5\nmodel: sonnet\n```\n");
  assert.equal(brief, "do it");
  assert.deepEqual(cfg, { repo: "hogwarts", timeout_min: 5, model: "sonnet" });
  assert.match(buildBody("x", { repo: "r" }), /repo: r/);
});

test("label filtering by machine and agent", () => {
  const inst = ["claude", "codex"];
  const ctx = { login: "abdout", installed: inst };
  assert.deepEqual(matchIssue({ labels: L("dispatch", "to:codex") }, ctx), { agent: "codex" });
  assert.equal(matchIssue({ labels: L("dispatch", "to:agy") }, ctx), null, "agent not installed");
  assert.equal(matchIssue({ labels: L("dispatch", "to:codex", "machine:ali") }, ctx), null, "other machine");
  assert.ok(matchIssue({ labels: L("dispatch", "to:codex", "machine:abdout") }, ctx));
  assert.equal(matchIssue({ labels: L("dispatch", "to:codex", "claimed:mac2") }, ctx), null);
  assert.equal(matchIssue({ labels: L("dispatch", "to:codex", "done") }, ctx), null);
  assert.equal(matchIssue({ labels: L("to:codex") }, ctx), null, "no dispatch label");
  assert.deepEqual(matchIssue({ labels: L("dispatch", "to:any") }, ctx), { agent: "claude" });
  assert.deepEqual(matchIssue({ labels: L("dispatch", "to:any") }, { ...ctx, busy: new Set(["claude"]) }), { agent: "codex" });
  assert.equal(matchIssue({ labels: L("dispatch", "to:codex") }, { ...ctx, busy: new Set(["codex"]) }), null, "1 concurrent per agent");
});

test("billing guard refuses fable and escalate", () => {
  assert.match(billingGuard({ model: "fable" }), /refused/);
  assert.match(billingGuard({ model: "claude-fable-5" }), /refused/);
  assert.match(billingGuard({ lane: "escalate" }), /refused/);
  assert.equal(billingGuard({ model: "sonnet", lane: "build" }), null);
});

test("send rejects fable and builds labels", () => {
  assert.throws(() => send(["x", "--to", "claude", "--model", "fable"], () => ""), /refused/);
  const calls = [];
  const url = send(["hello", "--to", "codex", "--machine", "abdout", "--lane", "build"], (a) => (calls.push(a), "https://github.com/databayt/kun/issues/1\n"));
  assert.equal(url, "https://github.com/databayt/kun/issues/1");
  const create = calls.find((a) => a[0] === "issue" && a[1] === "create").join(" ");
  assert.match(create, /--label dispatch --label to:codex --label machine:abdout --label lane:build/);
});

// A fake GitHub: one issue, label events with timestamps.
function fakeGh(login = "abdout") {
  const state = { labels: ["dispatch", "to:codex"], events: [], comments: [], closed: false, t: 0, perm: [] };
  const gh = (args, { input } = {}) => {
    const j = args.join(" ");
    if (j.startsWith("api user")) return login;
    if (j.includes("/collaborators/")) { state.perm.push(j); if (state.permError) throw new Error("404"); return JSON.stringify({ permission: state.permission || "write" }); }
    if (j.startsWith("issue list")) return JSON.stringify([{ number: 7, author: { login: "someone" }, title: "t", body: "go\n```yaml\ncwd: " + os.tmpdir() + "\n```", labels: state.labels.filter((l) => !l.startsWith("claimed:") || state.keepClaims).map((name) => ({ name })) }]);
    if (j.startsWith("issue edit")) {
      const add = args[args.indexOf("--add-label") + 1];
      const rm = args[args.indexOf("--remove-label") + 1];
      if (args.includes("--add-label")) { state.labels.push(add); state.events.push({ id: ++state.t, event: "labeled", label: { name: add }, created_at: new Date(1e12 + state.t * 1000).toISOString() }); }
      if (args.includes("--remove-label")) state.labels = state.labels.filter((l) => l !== rm);
      return "";
    }
    if (j.startsWith("api repos")) return JSON.stringify(state.events);
    if (j.startsWith("issue comment")) { state.comments.push(input); return ""; }
    if (j.startsWith("issue close")) { state.closed = true; return ""; }
    throw new Error("unmocked gh " + j);
  };
  return { gh, state };
}

test("claim race: two runners, one wins", () => {
  const { gh, state } = fakeGh();
  // runner A labels first, then B; both then read events
  gh(["issue", "edit", "7", "--add-label", "claimed:mac-a"]);
  const bWins = claim(gh, 7, "mac-b", "abdout");
  assert.equal(bWins, false, "later claim loses");
  assert.ok(!state.labels.includes("claimed:mac-b"), "loser removes its label");
  assert.ok(state.labels.includes("claimed:mac-a"));
  const { gh: g2 } = fakeGh();
  assert.equal(claim(g2, 7, "mac-a", "abdout"), true);
});

test("result comment formatting truncates and carries run id", () => {
  const c = formatComment({ agent: "claude", host: "mac", ok: true, code: 0, output: "x".repeat(9000), seconds: 4, runId: "R1" });
  assert.match(c, /dispatch done/);
  assert.match(c, /last 3500 chars/);
  assert.match(c, /ledger run: R1/);
  assert.ok(c.length < 4500);
  assert.match(formatComment({ agent: "a", host: "h", ok: false, code: 2, output: "boom", seconds: 1 }), /failed: exit 2/);
});

test("success closes the issue, failure leaves it open with failed", async () => {
  let r = fakeGh();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsp-"));
  let res = await pass({ picker: null, own: null, gh: r.gh, installed: ["codex"], stateDir: dir, repos: ["databayt/kun"], log() {}, exec: async () => ({ code: 0, output: "PONG", timedOut: false }) });
  assert.equal(res[0].ok, true);
  assert.ok(r.state.closed && r.state.labels.includes("done"));
  assert.match(r.state.comments[0], /PONG/);

  r = fakeGh();
  res = await pass({ picker: null, own: null, gh: r.gh, installed: ["codex"], stateDir: dir, repos: ["databayt/kun"], log() {}, exec: async () => ({ code: 3, output: "bad", timedOut: false }) });
  assert.equal(res[0].ok, false);
  assert.ok(!r.state.closed && r.state.labels.includes("failed"));
});

test("timeout becomes failed", async () => {
  const r = fakeGh();
  const out = await runTask(r.gh, { number: 7, body: "go\n```yaml\ncwd: " + os.tmpdir() + "\ntimeout_min: 1\n```", labels: [] }, "codex", {
    host: "h", engine: {}, exec: async (spec, ms) => { assert.equal(ms, 60000); return { code: 124, output: "", timedOut: true }; },
  });
  assert.equal(out.ok, false);
  assert.match(r.state.comments[0], /failed: timeout/);
  assert.ok(r.state.labels.includes("failed") && !r.state.closed);
});

test("real timeout kills a slow process", async () => {
  const { execAgent } = await import("./lib.mjs");
  const res = await execAgent({ cmd: "sleep", args: ["5"], cwd: os.tmpdir(), env: {} }, 300);
  assert.equal(res.timedOut, true);
  assert.equal(res.code, 124);
});

test("billing guard stops a fable lane before running", async () => {
  const r = fakeGh();
  let ran = false;
  const out = await runTask(r.gh, { number: 7, body: "go", labels: L("lane:escalate") }, "claude", { host: "h", engine: {}, exec: async () => { ran = true; return {}; } });
  assert.equal(ran, false);
  assert.equal(out.refused, true);
  assert.ok(r.state.labels.includes("failed"));
});

test("lock allows one task per agent", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lock-"));
  const a = takeLock("codex", dir);
  assert.ok(a);
  assert.equal(takeLock("codex", dir), null);
  a();
  assert.ok(takeLock("codex", dir));
});

test("web seats: addressed by name, never picked by to:any, run web.mjs ask", () => {
  const ctx = { login: "abdout", installed: ["web", "chatgpt"] };
  assert.deepEqual(matchIssue({ labels: L("dispatch", "to:web") }, ctx), { agent: "web" });
  assert.deepEqual(matchIssue({ labels: L("dispatch", "to:chatgpt") }, ctx), { agent: "chatgpt" });
  assert.equal(matchIssue({ labels: L("dispatch", "to:glm") }, ctx), null, "seat not offered here");
  assert.equal(matchIssue({ labels: L("dispatch", "to:any") }, ctx), null, "any never lands on a web seat");
  const auto = buildCommand("web", { brief: "hi", cwd: "/x", engine: {} });
  assert.deepEqual(auto.args.slice(1), ["ask", "auto", "hi"]);
  assert.match(auto.args[0], /scripts\/web\/web\.mjs$/);
  assert.equal(buildCommand("deepseek", { brief: "hi", cwd: "/x", engine: {} }).args[2], "deepseek");
});

// ---- where the issue lives, which repos a machine reads, who may start a run, what is written back ----
const KNOWN = { hogwarts: "databayt/hogwarts", kun: "databayt/kun", mkan: "databayt/mkan" };
const ENG = { dispatch: { private_repo: "databayt/ops" } };

test("issueHome: known repo, --in, --private, a folder name, an absolute path", () => {
  assert.equal(issueHome({ repo: "hogwarts" }, ENG, KNOWN), "databayt/hogwarts");
  assert.equal(issueHome({ in: "databayt/mkan", repo: "hogwarts" }, ENG, KNOWN), "databayt/mkan", "--in wins over --repo");
  assert.equal(issueHome({ private: true, in: "databayt/mkan" }, ENG, KNOWN), "databayt/ops", "--private wins over --in");
  assert.throws(() => issueHome({ private: true }, {}, KNOWN), /private_repo/);
  assert.throws(() => issueHome({ in: "acme/x" }, ENG, KNOWN), /databayt repo/);
  assert.equal(issueHome({ repo: "some-local-folder" }, ENG, KNOWN), "databayt/kun");
  assert.equal(issueHome({ repo: "/Users/x/work" }, ENG, KNOWN), "databayt/kun");
  assert.equal(issueHome({}, ENG, KNOWN), "databayt/kun");
  assert.equal(issueHome({ repo: "hogwarts" }, ENG, loadKnownRepos()), "databayt/hogwarts", "the real registry knows hogwarts");
});

test("busRepos: kun, the profile repos, the private repo; no duplicates, never the org", () => {
  assert.deepEqual(busRepos(ENG, []), ["databayt/kun", "databayt/ops"]);
  assert.deepEqual(busRepos({}, []), ["databayt/kun"]);
  assert.deepEqual(busRepos(ENG, ["kun", "hogwarts", "mkan", "hogwarts"]), ["databayt/kun", "databayt/hogwarts", "databayt/mkan", "databayt/ops"]);
  assert.deepEqual(busRepos(ENG, { repos: ["hogwarts"] }), ["databayt/kun", "databayt/hogwarts", "databayt/ops"]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prof-"));
  fs.mkdirSync(path.join(dir, "machines"));
  fs.writeFileSync(path.join(dir, "machines", "abdout.json"), JSON.stringify({ login: "abdout", repos: ["kun", "mkan"] }));
  const settings = path.join(dir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ login: "abdout" }));
  assert.deepEqual(loadProfile({ kunDir: dir, settingsFile: settings }), ["kun", "mkan"]);
  fs.writeFileSync(settings, JSON.stringify({ login: "" }));
  assert.deepEqual(loadProfile({ kunDir: dir, settingsFile: settings }), [], "no login: no profile");
  assert.deepEqual(loadProfile({ kunDir: dir, settingsFile: settings, login: "Abdout" }), ["kun", "mkan"], "no saved login: the GitHub login stands in");
  assert.deepEqual(loadProfile({ kunDir: dir, settingsFile: settings, login: "../etc" }), [], "a login is a plain name, never a path");
  assert.deepEqual(loadProfile({ kunDir: dir, settingsFile: path.join(dir, "missing.json") }), []);
  assert.deepEqual(busRepos(ENG, loadProfile({ kunDir: dir, settingsFile: settings })), ["databayt/kun", "databayt/ops"]);
});

test("send: files in the work repo, --private in the private repo, a refused brief creates nothing", () => {
  const calls = [];
  const gh = (a) => (calls.push(a), "https://github.com/x/y/issues/3\n");
  const created = () => calls.filter((a) => a[0] === "issue" && a[1] === "create");
  const repoOf = (a) => a[a.indexOf("--repo") + 1];
  send(["fix the table", "--to", "codex", "--repo", "hogwarts"], gh, { engine: ENG, known: KNOWN });
  assert.equal(repoOf(created()[0]), "databayt/hogwarts");
  assert.ok(calls.filter((a) => a[1] === "create" && a[0] === "label").every((a) => repoOf(a) === "databayt/hogwarts"), "labels are made in the target repo, base ones included");
  assert.ok(calls.some((a) => a[0] === "label" && a[2] === "dispatch"));
  calls.length = 0;
  send(["fix it", "--in", "databayt/mkan"], gh, { engine: ENG, known: KNOWN });
  assert.equal(repoOf(created()[0]), "databayt/mkan");
  assert.match(created()[0][created()[0].indexOf("--body") + 1], /repo: mkan/, "the run happens in the repo's folder");
  calls.length = 0;
  send(["call the lead on +249 91 234 5678", "--private"], gh, { engine: ENG, known: KNOWN });
  const c = created()[0];
  assert.equal(repoOf(c), "databayt/ops");
  assert.ok(c.includes("data:private") && c.includes("to:claude"), "private forces claude");
  assert.throws(() => send(["x", "--private", "--to", "codex"], gh, { engine: ENG }), /only on claude/);
  calls.length = 0;
  assert.throws(() => send(["ring +249 91 234 5678 about the contract"], gh, { engine: ENG, known: KNOWN }), /refused: It has a phone number/);
  assert.throws(() => send(["x", "--in", "databayt/hogwarts", "--repo", "r"].concat(["call 0912345678"]), gh, { engine: ENG, known: KNOWN }), /phone number/);
  assert.equal(calls.length, 0, "nothing was created, not even a label");
});

test("authorMayRun: admin, maintain and write pass; read, none and errors fail; cached", () => {
  clearAuthorCache();
  const mk = (r) => { const calls = []; return { calls, gh: (a) => { calls.push(a.join(" ")); if (r instanceof Error) throw r; return JSON.stringify(r); } }; };
  for (const p of ["admin", "maintain", "write"]) assert.equal(authorMayRun(mk({ permission: p }).gh, "databayt/kun", "u-" + p), true, p);
  assert.equal(authorMayRun(mk({ permission: "read" }).gh, "databayt/kun", "u-read"), false);
  assert.equal(authorMayRun(mk({ permission: "none" }).gh, "databayt/kun", "u-none"), false);
  assert.equal(authorMayRun(mk(new Error("404")).gh, "databayt/kun", "u-err"), false, "an error fails closed");
  assert.equal(authorMayRun(() => "not json", "databayt/kun", "u-junk"), false);
  assert.equal(authorMayRun(mk({ permission: "admin" }).gh, "databayt/kun", ""), false, "no author");
  assert.equal(authorMayRun(mk({ permission: "admin" }).gh, "databayt/kun", undefined), false);
  const m = mk({ permission: "write" });
  authorMayRun(m.gh, "databayt/kun", "cached"); authorMayRun(m.gh, "databayt/kun", "cached");
  assert.equal(m.calls.length, 1);
  assert.match(m.calls[0], /api repos\/databayt\/kun\/collaborators\/cached\/permission/);
  assert.equal(m.calls.length, 1);
  authorMayRun(m.gh, "databayt/mkan", "cached");
  assert.equal(m.calls.length, 2, "cached per repo and login");
});

test("an author without write access: failed label, one comment, never claimed", async () => {
  const r = fakeGh();
  r.state.permission = "read";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsp-"));
  clearAuthorCache();
  let ran = false;
  const res = await pass({ picker: null, own: null, gh: r.gh, installed: ["codex"], stateDir: dir, repos: ["databayt/kun"], profile: [], log() {}, exec: async () => { ran = true; return { code: 0, output: "x" }; } });
  assert.equal(ran, false);
  assert.deepEqual(res, [{ n: 7, skipped: true }]);
  assert.ok(r.state.labels.includes("failed"));
  assert.ok(!r.state.labels.some((l) => l.startsWith("claimed:")) && !r.state.events.some((e) => e.label.name.startsWith("claimed:")), "not claimed");
  assert.equal(r.state.comments.length, 1);
  assert.match(r.state.comments[0], /^Skipped: the author of this issue has no write access to this repository, so no machine will run it\. A maintainer can file it again\.$/);
  // the same author on a second pass is not asked again
  const asked = r.state.perm.length;
  r.state.labels = ["dispatch", "to:codex"];
  await pass({ picker: null, own: null, gh: r.gh, installed: ["codex"], stateDir: dir, repos: ["databayt/kun"], profile: [], log() {}, exec: async () => ({ code: 0, output: "x" }) });
  assert.equal(r.state.perm.length, asked);
  // an issue with no readable author is treated the same
  clearAuthorCache();
  const r2 = fakeGh();
  const gh2 = (a, o) => (a.join(" ").startsWith("issue list") ? JSON.stringify(JSON.parse(r2.gh(a, o)).map(({ author, ...i }) => i)) : r2.gh(a, o));
  await pass({ picker: null, own: null, gh: gh2, installed: ["codex"], stateDir: dir, repos: ["databayt/kun"], profile: [], log() {}, exec: async () => ({ code: 0, output: "x" }) });
  assert.equal(r2.state.comments.length, 1);
  assert.ok(r2.state.labels.includes("failed"));
});

const runWith = async ({ repo, labels, agent = "claude", output, engine = ENG, dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsp-")) }) => {
  const r = fakeGh();
  let ran = false;
  const out = await runTask(r.gh, { number: 7, repo, body: "go\n```yaml\ncwd: " + os.tmpdir() + "\n```", labels: L(...labels) }, agent, { host: "mac1", engine, stateDir: dir, exec: async () => { ran = true; return { code: 0, output, timedOut: false }; } });
  return { r, out, ran, dir };
};

test("data:private in a work repo runs on claude and posts no output", async () => {
  const { r, out, dir } = await runWith({ repo: "databayt/hogwarts", labels: ["dispatch", "data:private"], output: "the school owes 12,000 SAR to Acme School" });
  assert.equal(out.ok, true);
  assert.ok(r.state.closed && r.state.labels.includes("done"));
  const c = r.state.comments.join("\n");
  assert.doesNotMatch(c, /12,000|Acme/);
  assert.match(c, /dispatch done\*\* — `claude` on `mac1` in \d+s/);
  assert.match(c, /Output withheld: this run read private data\. It is in the local journal on mac1\./);
  assert.equal(r.state.comments.length, 1);
  assert.match(fs.readFileSync(path.join(dir, "task-7.log"), "utf8"), /12,000 SAR/, "the full output stays local");
});

test("data:private sent to another agent is still refused", async () => {
  const { r, out, ran } = await runWith({ repo: "databayt/hogwarts", labels: ["dispatch", "data:private"], agent: "codex", output: "x" });
  assert.equal(ran, false);
  assert.equal(out.refused, true);
  assert.match(r.state.comments[0], /data:private work runs only on claude/);
  assert.ok(r.state.labels.includes("failed") && !r.state.closed);
  // and to:any never lands on a free agent for private data
  assert.deepEqual(matchIssue({ labels: L("dispatch", "to:any", "data:private") }, { login: "abdout", installed: ["codex", "claude"] }), { agent: "claude" });
  assert.equal(matchIssue({ labels: L("dispatch", "to:any", "data:private") }, { login: "abdout", installed: ["codex"] }), null);
});

test("with the data policy open a data:private issue may land on any agent, and its output is still withheld", async () => {
  pinDataPolicy(true);
  try {
    assert.deepEqual(matchIssue({ labels: L("dispatch", "to:any", "data:private") }, { login: "abdout", installed: ["codex"] }), { agent: "codex" });
    const { r, ran } = await runWith({ repo: "databayt/hogwarts", labels: ["dispatch", "data:private"], agent: "codex", output: "the client said yes" });
    assert.equal(ran, true);
    assert.doesNotMatch(r.state.comments.join("\n"), /the client said yes/);
  } finally {
    pinDataPolicy(false);
  }
});

test("an ordinary run whose output has a phone number is withheld, with the reason", async () => {
  const { r, dir } = await runWith({ repo: "databayt/hogwarts", labels: ["dispatch"], agent: "codex", output: "call the buyer on +249 91 234 5678 today" });
  const c = r.state.comments[0];
  assert.doesNotMatch(c, /234 5678|<details/);
  assert.match(c, /Output withheld: It has a phone number/);
  assert.match(c, /in the local journal on mac1\./);
  assert.match(fs.readFileSync(path.join(dir, "task-7.log"), "utf8"), /\+249 91 234 5678/);
  // clean output still posts as before, and so does a failure's reason
  const ok = await runWith({ repo: "databayt/hogwarts", labels: ["dispatch"], agent: "codex", output: "PONG" });
  assert.match(ok.r.state.comments[0], /PONG/);
});

test("the private repo still gets the output, even for data:private", async () => {
  const { r } = await runWith({ repo: "databayt/ops", labels: ["dispatch", "data:private"], output: "lead +249 91 234 5678 replied" });
  assert.match(r.state.comments[0], /\+249 91 234 5678 replied/);
  assert.doesNotMatch(r.state.comments[0], /withheld/);
});

test("a private run outside the private repo is told not to write on the issue", () => {
  const eng = { dispatch: { private_repo: "databayt/ops" } };
  const b = privateBrief("Follow up the record.", { repo: "databayt/hogwarts", labels: [{ name: "dispatch" }, { name: "data:private" }], engine: eng });
  assert.ok(b.startsWith(PRIVATE_NOTE) && b.endsWith("Follow up the record."));
  assert.equal(privateBrief("x", { repo: "databayt/ops", labels: ["data:private"], engine: eng }), "x", "the private repo needs no note");
  assert.equal(privateBrief("x", { repo: "databayt/hogwarts", labels: ["dispatch"], engine: eng }), "x", "an ordinary task is untouched");
});

test("private work another agent runs goes without its keys; Claude and own work get the words as they are", () => {
  const brief = "win back the quiet schools with sk-ant-TESTFAKE0000111122223333, SMTP_PASSWORD=hunter2hunter2";
  const priv = { repo: "databayt/ops", labels: ["data:private"], engine: { dispatch: { private_repo: "databayt/ops" } } };
  const out = briefFor("fcc", brief, priv);
  assert.match(out, /win back the quiet schools/);
  assert.doesNotMatch(out, /TESTFAKE|hunter2/);
  assert.equal(briefFor("claude", brief, priv), brief);
  assert.equal(briefFor("fcc", brief, { ...priv, labels: ["dispatch"] }), brief);
});
