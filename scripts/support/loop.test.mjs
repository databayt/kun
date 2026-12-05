// Subprocess tests of loop.mjs: a temp HOME, KUN_DIR and HOGWARTS_DIR, and `npx` / `hermes` stubs first on PATH.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const LOOP = new URL("./loop.mjs", import.meta.url).pathname;
const ID = "alabidae-20261205-001";

function env({ kbAuto = false, intake = false, door = "report", stage = "kb" } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "loop-"));
  const home = path.join(root, "home"), kun = path.join(root, "kun"), hog = path.join(root, "hog"), bin = path.join(root, "bin");
  for (const d of [home, bin, path.join(kun, ".claude"), path.join(hog, "src/components/chatbot")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(kun, ".claude/engine.json"), JSON.stringify({ jobs: { $support: { live: false, trial: false, kbAuto, intake }, $lanes: {} } }));
  fs.writeFileSync(path.join(hog, "src/components/chatbot/support-index.json"), JSON.stringify([{ slug: "login", title: { en: "Login" }, keywords: ["login"], answer: { ar: "x", en: "y" } }]));
  const log = path.join(root, "stub.log");
  fs.writeFileSync(path.join(bin, "npx"), `#!/usr/bin/env node
const fs = require("fs"); const a = process.argv.slice(2);
if (a.some((x) => x.includes("scrub-cli"))) { const t = JSON.parse(fs.readFileSync(0, "utf8")).texts; console.log(JSON.stringify({ ok: true, results: t.map(() => ({ ok: true, hits: [] })) })); }
else fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + "\\n");
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "hermes"), `#!/usr/bin/env node
console.log(JSON.stringify({ symptom: "teacher cannot sign in", keywords: ["login", "دخول", "password"], answerAr: "افتح صفحة الدخول", answerEn: "Open the login page", guideSlug: "login" }));
`, { mode: 0o755 });
  // kun-claude.sh stub: logs its argv + cwd, answers a kb entry for the kb stage and a short reply otherwise
  const kc = path.join(root, "kc.log");
  fs.mkdirSync(path.join(home, ".claude/bin"), { recursive: true });
  const kcjs = path.join(root, "kc.cjs");
  fs.writeFileSync(path.join(home, ".claude/bin/kun-claude.sh"), `exec node ${JSON.stringify(kcjs)} "$@"\n`, { mode: 0o755 }); // runLane runs it with bash
  fs.writeFileSync(kcjs, `const fs = require("fs"); fs.appendFileSync(${JSON.stringify(kc)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), job: process.env.KUN_JOB }) + "\\n");
if (process.env.KUN_JOB === "support:kb") console.log(JSON.stringify({ symptom: "teacher cannot sign in", keywords: ["login", "دخول", "password"], answerAr: "افتح صفحة الدخول", answerEn: "Open the login page", guideSlug: "login" }));
else console.log("Open the login page and reset the password from the school admin.");
`, { mode: 0o755 });
  const kcalls = () => (fs.existsSync(kc) ? fs.readFileSync(kc, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  const state = path.join(home, ".claude/state/support"), cache = path.join(home, ".cache/support/alabidae");
  fs.mkdirSync(state, { recursive: true }); fs.mkdirSync(path.join(cache, "cases"), { recursive: true });
  const draft = path.join(cache, "draft.txt"); fs.writeFileSync(draft, "reply text\n");
  fs.writeFileSync(path.join(state, "cases.json"), JSON.stringify({ cases: [{ id: ID, school: "alabidae", issue: null, url: null, title: "[login] x", topic: "login", stage, lane: "human", tier: 1, openedAt: "2026-12-05T10:00:00.000Z", slaDueAt: "2026-12-05T10:30:00.000Z", waitingOn: stage === "send" ? "human" : "agent", draftPath: draft, updatedAt: "x", door, inboxId: "inb-1" }] }));
  fs.writeFileSync(path.join(cache, "cases", ID + ".json"), JSON.stringify({ id: ID, school: "alabidae", chat: "door:" + door, door, text: "cannot login", scrubbedText: "cannot login", reply: "reply text", scrubbedReply: "reply text" }));
  const fixture = path.join(root, "inbox-fixture.json");
  const reply = (status, body) => fs.writeFileSync(fixture, JSON.stringify({ status, body }));
  const patches = () => (fs.existsSync(fixture + ".patches.jsonl") ? fs.readFileSync(fixture + ".patches.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  const run = (...args) => spawnSync("node", [LOOP, ...args], { encoding: "utf8", timeout: 60000, env: { ...process.env, SUPPORT_INBOX_FIXTURE: fixture, HOME: home, KUN_DIR: kun, HOGWARTS_DIR: hog, PATH: bin + path.delimiter + process.env.PATH } });
  const stub = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  const cases = () => JSON.parse(fs.readFileSync(path.join(state, "cases.json"), "utf8")).cases;
  return { bin, run, stub, cases, draft, reply, patches, state, cache, kcalls, home };
}

test("kb stage: kbAuto applies the entry (kb add --apply) without live", () => {
  const e = env({ kbAuto: true });
  const r = e.run("run", "kb", ID);
  assert.equal(r.status, 0, r.stderr);
  const add = e.stub().find((a) => a.includes("scripts/support/kb.ts"));
  assert.ok(add && add.includes("add") && add.includes("--apply"), JSON.stringify(e.stub()));
  assert.equal(e.cases()[0].stage, "done");
});

test("kb stage: without kbAuto and live the entry is a dry run (no --apply)", () => {
  const e = env({ kbAuto: false });
  const r = e.run("run", "kb", ID);
  assert.equal(r.status, 0, r.stderr);
  const add = e.stub().find((a) => a.includes("scripts/support/kb.ts"));
  assert.ok(add && add.includes("add") && !add.includes("--apply"), JSON.stringify(e.stub()));
});

test("send on chatbot delivers in-app: PATCH reply + status done, case -> kb, deliveredVia thread", () => {
  const e = env({ door: "chatbot", stage: "send" });
  e.reply(200, { ok: true, item: {}, delivered: "thread" });
  const r = e.run("send", ID);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(e.patches(), [{ id: "inb-1", reply: "reply text", status: "done" }]);
  const [c] = e.cases();
  assert.equal(c.stage, "kb"); assert.equal(c.waitingOn, "agent"); assert.equal(c.deliveredVia, "thread");
  assert.match(r.stdout, /delivered via thread/);
  const raw = JSON.parse(fs.readFileSync(path.join(e.cache, "cases", ID + ".json"), "utf8"));
  assert.equal(raw.reply, "reply text");
});

test("send on an anonymous report (delivered none) still goes to kb and says the person was not reached", () => {
  const e = env({ door: "report", stage: "send" });
  e.reply(200, { ok: true, item: {}, delivered: "none" });
  const r = e.run("send", ID);
  assert.equal(r.status, 0, r.stderr);
  const [c] = e.cases();
  assert.equal(c.stage, "kb"); assert.equal(c.deliveredVia, "none");
  assert.match(r.stdout, /could not be reached in-app/);
});

test("send that fails (delivered failed, or HTTP error) stays at send and exits non-zero", () => {
  for (const [status, body] of [[200, { ok: true, delivered: "failed" }], [500, {}]]) {
    const e = env({ door: "chatbot", stage: "send" });
    e.reply(status, body);
    const r = e.run("send", ID);
    assert.notEqual(r.status, 0);
    const [c] = e.cases();
    assert.equal(c.stage, "send"); assert.equal(c.deliveredVia, undefined); assert.equal(e.patches().length, 1);
  }
});

test("send refuses a missing or empty draft without a PATCH or a state change", () => {
  for (const body of [null, "  \n"]) {
    const e = env({ door: "chatbot", stage: "send" });
    if (body === null) fs.rmSync(e.draft); else fs.writeFileSync(e.draft, body);
    e.reply(200, { ok: true, delivered: "thread" });
    const r = e.run("send", ID);
    assert.equal(r.status, 2); assert.match(r.stderr, /refused - draft is missing or empty/);
    assert.equal(e.patches().length, 0); assert.equal(e.cases()[0].stage, "send");
  }
});

test("send refuses a draft the scrub gate blocks (not trimmed, no PATCH)", () => {
  const e = env({ door: "chatbot", stage: "send" });
  // npx stub: make scrub-cli fail closed
  const bin = path.dirname(spawnSync("which", ["npx"], { encoding: "utf8", env: { ...process.env, PATH: e.bin + path.delimiter + process.env.PATH } }).stdout.trim());
  fs.writeFileSync(path.join(bin, "npx"), `#!/usr/bin/env node
const fs = require("fs"); const t = JSON.parse(fs.readFileSync(0, "utf8")).texts; console.log(JSON.stringify({ ok: false, results: t.map(() => ({ ok: false, hits: [{ kind: "name" }] })) }));
`, { mode: 0o755 });
  e.reply(200, { ok: true, delivered: "thread" });
  const r = e.run("send", ID);
  assert.equal(r.status, 2); assert.match(r.stderr, /scrub blocked the draft: name/);
  assert.equal(e.patches().length, 0); assert.equal(e.cases()[0].stage, "send");
});

test("send --dry-run prints the PATCH body and changes nothing", () => {
  const e = env({ door: "report", stage: "send" });
  e.reply(200, { ok: true, delivered: "thread" });
  const r = e.run("send", ID, "--dry-run");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /"reply":"reply text".*"status":"done"|"status":"done"/);
  assert.equal(e.patches().length, 0); assert.equal(e.cases()[0].stage, "send");
});

test("send on a whatsapp case still waits in the send stage for the reply to appear in the group", () => {
  const e = env({ door: "whatsapp", stage: "send" });
  const r = e.run("send", ID);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(e.cases()[0].stage, "send");
  assert.match(r.stdout, /Once the reply shows in the group/);
});

test("ingest --no-inbox leaves an inbox-door case (raw file, no msgs) alone instead of crashing", () => {
  const e = env({ door: "report", stage: "ingest" });
  const r = e.run("ingest", "--no-inbox", "--no-advance", "--school", "alabidae");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(e.cases()[0].stage, "ingest");
});

test("WhatsApp ingest is unchanged: a seeded login question becomes a tier-2 case with a dry-run work order", () => {
  const e = env({ stage: "done" });
  const r = e.run("ingest", "--no-inbox", "--no-advance", "--school", "alabidae", "--seed", "ما قادر ادخل بكلمة السر");
  assert.equal(r.status, 0, r.stderr);
  const c = e.cases().find((x) => x.id !== ID);
  assert.ok(c, r.stdout);
  assert.equal(c.stage, "diagnose"); assert.equal(c.tier, 2); assert.equal(c.topic, "login"); assert.equal(c.waitingOn, "agent");
  assert.match(r.stdout, /dry-run work order/);
});

const fenced = (call, home) => {
  const a = call.argv, at = (f) => a[a.indexOf(f) + 1];
  return at("--tools") === "Read,Grep,Glob" && a.includes("--strict-mcp-config") && at("--disallowedTools").includes("Read(//**/.env*)") &&
    !at("--allowedTools").split(",").some((r) => r === "Read") && call.cwd.endsWith(path.join(".cache/support/.lane-cwd")) && fs.realpathSync(call.cwd).startsWith(fs.realpathSync(home));
};

test("kb stage under kbAuto runs on haiku inside the untrusted-text fence, not on hermes", () => {
  const e = env({ kbAuto: true });
  assert.equal(e.run("run", "kb", ID).status, 0);
  const [call] = e.kcalls();
  assert.ok(call, "kun-claude.sh was called");
  assert.ok(fenced(call, e.home), JSON.stringify(call));
  assert.equal(e.cases()[0].lane, "haiku");
});

test("draft stage under intake runs fenced on haiku and writes a private draft; without intake haiku is never called", () => {
  const on = env({ intake: true, door: "chatbot", stage: "draft" });
  assert.equal(on.run("run", "draft", ID).status, 0);
  assert.ok(fenced(on.kcalls()[0], on.home));
  const c = on.cases()[0];
  assert.equal(c.stage, "send"); assert.ok(c.draftPath && fs.readFileSync(c.draftPath, "utf8").includes("login page"));
  const off = env({ intake: false, door: "chatbot", stage: "draft" });
  off.run("run", "draft", ID); // an explicit run may still use the free lane, as before; it never reaches haiku
  assert.equal(off.kcalls().length, 0);
});
