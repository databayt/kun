// Subprocess tests of loop.mjs: a temp HOME, KUN_DIR and HOGWARTS_DIR, and `npx` / `hermes` stubs first on PATH.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const LOOP = new URL("./loop.mjs", import.meta.url).pathname;
const ID = "alabidae-20261205-001";

const STUB = new URL("./gateway-stub.mjs", import.meta.url).pathname;
// A fake pool gateway in its own process (the loop runs under spawnSync, which would starve an in-process server).
async function gateway(cfg) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gw-"));
  const cf = path.join(dir, "cfg.json"), lf = path.join(dir, "log.jsonl");
  fs.writeFileSync(cf, JSON.stringify(cfg)); fs.writeFileSync(lf, "");
  const child = spawn(process.execPath, [STUB, cf, lf], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise((res) => child.stdout.on("data", (d) => { const m = /PORT (\d+)/.exec(String(d)); if (m) res(Number(m[1])); }));
  return { url: "http://127.0.0.1:" + port, log: () => fs.readFileSync(lf, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)), set: (c) => fs.writeFileSync(cf, JSON.stringify(c)), stop: () => child.kill() };
}
const MODELS = ["m/one", "m/two"];
const PEOPLE = [{ kind: "student", id: "s1", givenName: "مازن", middleName: "", surname: "الطيب" }, { kind: "guardian", id: "g1", givenName: "سلمى", middleName: "", surname: "عوض" }];
const KB_JSON = { symptom: "teacher cannot sign in", keywords: ["login", "دخول", "password"], answerAr: "افتح صفحة الدخول", answerEn: "Open the login page", guideSlug: "login" };

function env({ kbAuto = false, intake = false, door = "report", stage = "kb", rawText = "cannot login", rawReply = "reply text", inbox, trial = false, people = PEOPLE, waDb = true, waitingOn, openOn = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "loop-"));
  const home = path.join(root, "home"), kun = path.join(root, "kun"), hog = path.join(root, "hog"), bin = path.join(root, "bin");
  for (const d of [home, bin, path.join(kun, ".claude"), path.join(hog, "src/components/chatbot")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(kun, ".claude/engine.json"), JSON.stringify({ jobs: { $support: { live: false, trial, kbAuto, intake, ...(inbox === undefined ? {} : { inbox }), open: openOn, openModels: MODELS }, $lanes: {} } }));
  fs.writeFileSync(path.join(hog, "src/components/chatbot/support-index.json"), JSON.stringify([{ slug: "login", title: { en: "Login" }, keywords: ["login"], answer: { ar: "x", en: "y" } }]));
  // sqlite3 stub: SQLITE_MODE=denied|unable fails like the real one under macOS privacy; else it prints SQLITE_JSON (default no rows)
  fs.writeFileSync(path.join(bin, "sqlite3"), `#!/usr/bin/env node
const m = process.env.SQLITE_MODE;
if (m === "denied") { console.error("Error: in prepare, authorization denied (23)"); process.exit(1); }
if (m === "unable") { console.error("Error: unable to open database file"); process.exit(1); }
console.log(process.env.SQLITE_JSON || "[]");
`, { mode: 0o755 });
  if (waDb) { const w = path.join(home, "Library/Group Containers/group.net.whatsapp.WhatsApp.shared"); fs.mkdirSync(w, { recursive: true }); fs.writeFileSync(path.join(w, "ChatStorage.sqlite"), ""); }
  const roster = path.join(root, "roster.json"); fs.writeFileSync(roster, JSON.stringify(people));
  const xenv = { SUPPORT_ROSTER_FIXTURE: roster, KUN_POOL_KEY: "k-test" };
  const log = path.join(root, "stub.log");
  fs.writeFileSync(path.join(bin, "npx"), `#!/usr/bin/env node
const fs = require("fs"); const a = process.argv.slice(2);
if (a.some((x) => x.includes("scrub-cli"))) { const t = JSON.parse(fs.readFileSync(0, "utf8")).texts; const rs = t.map((x) => (/مازن|الطيب/.test(x) ? { ok: false, hits: [{ kind: "name" }] } : { ok: true, hits: [] })); console.log(JSON.stringify({ ok: rs.every((r) => r.ok), results: rs })); }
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
  fs.writeFileSync(path.join(state, "cases.json"), JSON.stringify({ cases: [{ id: ID, school: "alabidae", issue: null, url: null, title: "[login] x", topic: "login", stage, lane: "human", tier: 1, openedAt: "2026-12-05T10:00:00.000Z", slaDueAt: "2026-12-05T10:30:00.000Z", waitingOn: waitingOn || (stage === "send" ? "human" : "agent"), draftPath: draft, updatedAt: "x", door, inboxId: "inb-1" }] }));
  fs.writeFileSync(path.join(cache, "cases", ID + ".json"), JSON.stringify({ id: ID, school: "alabidae", chat: "door:" + door, door, sender: "رامي", text: rawText, scrubbedText: "cannot login", reply: rawReply, scrubbedReply: "reply text" }));
  const fixture = path.join(root, "inbox-fixture.json");
  const reply = (status, body) => fs.writeFileSync(fixture, JSON.stringify({ status, body }));
  const patches = () => (fs.existsSync(fixture + ".patches.jsonl") ? fs.readFileSync(fixture + ".patches.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  const run = (...args) => spawnSync("node", [LOOP, ...args], { encoding: "utf8", timeout: 60000, env: { ...process.env, SUPPORT_INBOX_FIXTURE: fixture, HOME: home, KUN_DIR: kun, HOGWARTS_DIR: hog, PATH: bin + path.delimiter + process.env.PATH, ...xenv } });
  const stub = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  const cases = () => JSON.parse(fs.readFileSync(path.join(state, "cases.json"), "utf8")).cases;
  const meta = () => JSON.parse(fs.readFileSync(path.join(state, "cases-meta.json"), "utf8"));
  const health = () => JSON.parse(fs.readFileSync(path.join(state, "health.json"), "utf8"));
  return { bin, run, stub, cases, draft, reply, patches, state, cache, kcalls, home, xenv, meta, health, root };
}

test("kb stage: kbAuto applies the entry (kb add --apply) without live", async () => {
  const g = await gateway({ "*": { content: JSON.stringify(KB_JSON) } });
  try {
    const e = env({ kbAuto: true });
    Object.assign(e.xenv, { KUN_POOL_URL: g.url });
    const r = e.run("run", "kb", ID);
    assert.equal(r.status, 0, r.stderr);
    const add = e.stub().find((a) => a.includes("scripts/support/kb.ts"));
    assert.ok(add && add.includes("add") && add.includes("--apply"), JSON.stringify(e.stub()));
    assert.equal(e.cases()[0].stage, "done");
  } finally { g.stop(); }
});

test("kb stage: without kbAuto and live the entry is a dry run (no --apply)", async () => {
  const g = await gateway({ "*": { content: JSON.stringify(KB_JSON) } });
  try {
    const e = env({ kbAuto: false });
    Object.assign(e.xenv, { KUN_POOL_URL: g.url });
    const r = e.run("run", "kb", ID);
    assert.equal(r.status, 0, r.stderr);
    const add = e.stub().find((a) => a.includes("scripts/support/kb.ts"));
    assert.ok(add && add.includes("add") && !add.includes("--apply"), JSON.stringify(e.stub()));
  } finally { g.stop(); }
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

// A fake send.mjs: logs its argv (and the text file it was given) to a file, answers from a JSON file. No screen, no WhatsApp.
function fakeSender(e, answer) {
  const f = path.join(e.root, "fake-send.cjs"), ans = path.join(e.root, "fake-send.json"), lg = path.join(e.root, "fake-send.log");
  fs.writeFileSync(ans, JSON.stringify(answer));
  fs.writeFileSync(f, `const fs = require("fs"); const a = process.argv.slice(2); const file = a[a.indexOf("--file") + 1];
fs.appendFileSync(${JSON.stringify(lg)}, JSON.stringify({ argv: a, text: fs.readFileSync(file, "utf8") }) + "\\n");
const ans = JSON.parse(fs.readFileSync(${JSON.stringify(ans)}, "utf8")); console.log(JSON.stringify(a.includes("--check") ? ans.check : ans.go));`);
  e.xenv.SUPPORT_SEND_BIN = f;
  return { calls: () => (fs.existsSync(lg) ? fs.readFileSync(lg, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []), goCalls: function () { return this.calls().filter((c) => !c.argv.includes("--check")); }, set: (x) => fs.writeFileSync(ans, JSON.stringify(x)) };
}
const CHECK_OK = { ok: true, sent: false, check: true, chat: 6, chatTitle: "Room Alpha", willOpen: false, checks: { text: true } };
const sha = (t) => createHash("sha256").update(t).digest("hex");

test("send on a whatsapp case is a preview: JSON with text, chat title, check and hash; only --check runs, the case stays at send", () => {
  const e = env({ door: "whatsapp", stage: "send" });
  const fs_ = fakeSender(e, { check: CHECK_OK });
  const r = e.run("send", ID);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout.trim().split("\n").pop());
  assert.equal(j.preview, true); assert.equal(j.text, "reply text"); assert.equal(j.chatTitle, "Room Alpha"); assert.equal(j.check.ok, true); assert.equal(j.hash, sha("reply text"));
  assert.equal(fs_.goCalls().length, 0); assert.equal(fs_.calls().length, 1); assert.ok(fs_.calls()[0].argv.includes("--check"));
  assert.equal(e.cases()[0].stage, "send");
});

test("send --go --expect <hash> sends exactly the hashed text, records sentAt/sentRow and moves the case to kb", () => {
  const e = env({ door: "whatsapp", stage: "send" });
  const s = fakeSender(e, { check: CHECK_OK, go: { ok: true, sent: true, row: 777, chat: 6, at: "2026-12-07T10:00:00.000Z" } });
  const r = e.run("send", ID, "--go", "--expect", sha("reply text"));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(s.goCalls().length, 1); assert.equal(s.goCalls()[0].text, "reply text"); assert.ok(s.goCalls()[0].argv.includes(ID));
  const [c] = e.cases(); assert.equal(c.stage, "kb"); assert.equal(c.waitingOn, "agent");
  const m = e.meta()[ID]; assert.equal(m.sentRow, 777); assert.equal(m.sentAt, "2026-12-07T10:00:00.000Z");
  assert.equal(JSON.parse(fs.readFileSync(path.join(e.cache, "cases", ID + ".json"), "utf8")).reply, "reply text");
});

test("send --go refuses without --expect and on a hash mismatch (draft changed): nothing sent, case unchanged", () => {
  const e = env({ door: "whatsapp", stage: "send" });
  const s = fakeSender(e, { check: CHECK_OK, go: { ok: true, sent: true, row: 1, chat: 6, at: "x" } });
  let r = e.run("send", ID, "--go"); assert.equal(r.status, 2); assert.match(r.stderr, /--expect/);
  r = e.run("send", ID, "--go", "--expect", sha("an older draft")); assert.equal(r.status, 2); assert.match(r.stderr, /hash mismatch/);
  assert.equal(s.calls().length, 0); assert.equal(e.cases()[0].stage, "send");
});

test("send --go answered unknown: waits on a human with a note, a second --go is refused until --clear-unknown", () => {
  const e = env({ door: "whatsapp", stage: "send" });
  const s = fakeSender(e, { check: CHECK_OK, go: { ok: false, sent: "unknown", reason: "row-not-confirmed", detail: "no matching row appeared", chat: 6 } });
  const h = sha("reply text");
  let r = e.run("send", ID, "--go", "--expect", h); assert.equal(r.status, 1);
  let [c] = e.cases(); assert.equal(c.stage, "send"); assert.equal(c.waitingOn, "human");
  assert.match(e.meta()[ID].note, /unknown.*do not resend.*--clear-unknown/); assert.equal(e.meta()[ID].sendUnknown.reason, "row-not-confirmed");
  r = e.run("send", ID, "--go", "--expect", h); assert.equal(r.status, 2); assert.match(r.stderr, /--clear-unknown/); assert.equal(s.goCalls().length, 1);
  s.set({ check: CHECK_OK, go: { ok: true, sent: true, row: 9, chat: 6, at: "2026-12-07T11:00:00.000Z" } });
  r = e.run("send", ID, "--clear-unknown", "--go", "--expect", h); assert.equal(r.status, 0, r.stderr);
  assert.equal(s.goCalls().length, 2); assert.equal(e.cases()[0].stage, "kb"); assert.equal(e.meta()[ID].sentRow, 9);
});

test("send --go refused by the sender (sent false): stays at send with the reason as the note, exit 1; a sender that says nothing = unknown", () => {
  const e = env({ door: "whatsapp", stage: "send" });
  const s = fakeSender(e, { check: CHECK_OK, go: { ok: false, sent: false, reason: "user-active", detail: "idle 30 s, need 120", chat: 6 } });
  const h = sha("reply text");
  let r = e.run("send", ID, "--go", "--expect", h); assert.equal(r.status, 1);
  assert.equal(e.cases()[0].stage, "send"); assert.match(e.meta()[ID].note, /user-active/); assert.equal(e.meta()[ID].sendUnknown, undefined);
  s.set({ check: CHECK_OK, go: "not json at all" });
  fs.writeFileSync(e.xenv.SUPPORT_SEND_BIN, `console.log("boom");`);
  r = e.run("send", ID, "--go", "--expect", h); assert.equal(r.status, 1);
  assert.equal(e.meta()[ID].sendUnknown.reason, "no-result"); assert.equal(e.cases()[0].waitingOn, "human");
});

test("the loop dies in the middle of a send: the next --go is refused, nothing is posted twice", () => {
  const e = env({ door: "whatsapp", stage: "send" });
  const s = fakeSender(e, { check: CHECK_OK, go: { ok: true, sent: true, row: 1, chat: 6 } }), h = sha("reply text");
  const good = fs.readFileSync(e.xenv.SUPPORT_SEND_BIN, "utf8");
  fs.writeFileSync(e.xenv.SUPPORT_SEND_BIN, `process.kill(process.ppid, "SIGKILL");`);
  e.run("send", ID, "--go", "--expect", h);
  assert.equal(e.meta()[ID].sendUnknown.reason, "in-flight");
  fs.writeFileSync(e.xenv.SUPPORT_SEND_BIN, good);
  const r = e.run("send", ID, "--go", "--expect", h);
  assert.equal(r.status, 2); assert.match(r.stderr, /ended unknown \(in-flight\)/); assert.equal(s.goCalls().length, 0);
});

test("approve, then outgoing: waits while the Mac is busy, sends once when it is free, and only the approved text", () => {
  const e = env({ door: "whatsapp", stage: "send" }), h = sha("reply text");
  const s = fakeSender(e, { check: CHECK_OK, go: { ok: false, sent: false, reason: "user-active", detail: "idle 3 s" } });
  assert.equal(e.run("send", ID, "--approve", "--expect", "nope").status, 2);
  const last = (r) => JSON.parse(r.stdout.trim().split("\n").pop());
  assert.equal(last(e.run("outgoing")).waiting, 0); assert.equal(s.goCalls().length, 0, "nothing goes out without an approval");
  assert.equal(last(e.run("send", ID, "--approve", "--expect", h)).approved, true); assert.equal(s.goCalls().length, 0);
  assert.equal(last(e.run("outgoing")).reason, "user-active"); assert.ok(e.meta()[ID].approved); assert.equal(e.cases()[0].stage, "send");
  s.set({ check: CHECK_OK, go: { ok: true, sent: true, row: 9, chat: 6, at: "2026-12-07T10:00:00.000Z" } });
  assert.equal(last(e.run("outgoing")).sent, true); assert.equal(e.cases()[0].stage, "kb"); assert.equal(e.meta()[ID].approved, undefined);
  e.run("outgoing"); assert.equal(s.goCalls().length, 2, "never a second message");
});

test("an older copy of the state saved over a finished send cannot post the reply twice", () => {
  const e = env({ door: "whatsapp", stage: "send" }), h = sha("reply text");
  const s = fakeSender(e, { check: CHECK_OK, go: { ok: true, sent: true, row: 9, chat: 6 } });
  e.run("send", ID, "--approve", "--expect", h);
  const files = ["cases.json", "cases-meta.json"].map((f) => path.join(e.state, f)), old = files.map((f) => fs.readFileSync(f, "utf8"));
  e.run("outgoing"); assert.equal(s.goCalls().length, 1);
  files.forEach((f, i) => fs.writeFileSync(f, old[i])); // what a slow ingest does
  e.run("outgoing"); e.run("outgoing");
  assert.equal(s.goCalls().length, 1); assert.equal(e.meta()[ID].sendUnknown.reason, "already-pressed"); assert.equal(e.cases()[0].waitingOn, "human");
});

test("outgoing: an old approval, a changed draft, a cancelled one and an unknown send never go out again by themselves", () => {
  const h = sha("reply text"), ok = { check: CHECK_OK, go: { ok: true, sent: true, row: 9, chat: 6 } };
  const patch = (e, f) => { const p = path.join(e.state, "cases-meta.json"), m = JSON.parse(fs.readFileSync(p, "utf8")); f(m[ID]); fs.writeFileSync(p, JSON.stringify(m)); };
  let e = env({ door: "whatsapp", stage: "send" }), s = fakeSender(e, ok);
  e.run("send", ID, "--approve", "--expect", h); patch(e, (m) => (m.approved.at = new Date(Date.now() - 3 * 3600e3).toISOString())); e.run("outgoing");
  assert.equal(s.goCalls().length, 0); assert.match(e.meta()[ID].note, /not sent within 2 hours/); assert.equal(e.cases()[0].waitingOn, "human");
  e = env({ door: "whatsapp", stage: "send" }); s = fakeSender(e, ok);
  e.run("send", ID, "--approve", "--expect", h); fs.writeFileSync(e.cases()[0].draftPath, "another text"); e.run("outgoing");
  assert.equal(s.goCalls().length, 0); assert.equal(e.meta()[ID].approved, undefined);
  e = env({ door: "whatsapp", stage: "send" }); s = fakeSender(e, ok);
  e.run("send", ID, "--approve", "--expect", h); e.run("send", ID, "--cancel"); e.run("outgoing"); assert.equal(s.goCalls().length, 0);
  e = env({ door: "whatsapp", stage: "send" }); s = fakeSender(e, { check: CHECK_OK, go: { ok: false, sent: "unknown", reason: "row-not-confirmed" } });
  e.run("send", ID, "--approve", "--expect", h); e.run("outgoing"); e.run("outgoing"); assert.equal(s.goCalls().length, 1); assert.equal(e.cases()[0].waitingOn, "human");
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

const outbox = (e, name) => path.join(e.cache, "outbox", name);

test("kb stage on the open lane: masked prompt, no tools, no kun-claude call, a clean entry is applied", async () => {
  const g = await gateway({ "*": { content: JSON.stringify(KB_JSON) } });
  try {
    const e = env({ kbAuto: true, rawText: "مازن الطيب لا يستطيع الدخول", rawReply: "افتح صفحة الدخول يا مازن" });
    Object.assign(e.xenv, { KUN_POOL_URL: g.url });
    const r = e.run("run", "kb", ID);
    assert.equal(r.status, 0, r.stderr);
    const [req] = g.log();
    assert.equal(g.log().length, 1); assert.equal(req.hasTools, false); assert.equal(req.model, "m/one");
    assert.ok(!/مازن|الطيب/.test(req.text), "the model saw no name"); assert.match(req.text, /\[STUDENT_1\]/);
    assert.ok(!/مازن/.test(fs.readFileSync(outbox(e, ID + "-kb-prompt.md"), "utf8")), "the prompt file is masked too");
    assert.equal(e.kcalls().length, 0, "no kun-claude call: no haiku, no hermes");
    const add = e.stub().find((a) => a.includes("scripts/support/kb.ts"));
    assert.ok(add && add.includes("--apply"), JSON.stringify(e.stub()));
    assert.equal(e.cases()[0].stage, "done"); assert.equal(e.cases()[0].lane, "open"); assert.equal(e.meta()[ID].openModel, "m/one");
  } finally { g.stop(); }
});

test("kb stage: an entry that carries a mask tag is rejected, never unmasked", async () => {
  const g = await gateway({ "*": { content: JSON.stringify({ ...KB_JSON, symptom: "[STUDENT_1] cannot sign in" }) } });
  try {
    const e = env({ kbAuto: true, rawText: "مازن الطيب لا يستطيع الدخول" });
    Object.assign(e.xenv, { KUN_POOL_URL: g.url });
    assert.equal(e.run("run", "kb", ID).status, 0);
    const c = e.cases()[0];
    assert.equal(c.stage, "kb"); assert.equal(c.waitingOn, "human"); assert.match(e.meta()[ID].note, /mask tag/);
    assert.equal(e.stub().filter((a) => a.includes("scripts/support/kb.ts")).length, 0);
  } finally { g.stop(); }
});

test("draft stage under intake on the open lane (WhatsApp door): masked in, unmasked into the private draft, never sent", async () => {
  const g = await gateway({ "m/one": { status: 429 }, "m/two": { content: "أهلا بـ [STUDENT_1]، افتح صفحة الدخول من الرابط" } });
  try {
    const e = env({ intake: true, door: "whatsapp", stage: "draft", rawText: "مازن الطيب لا يستطيع الدخول" });
    Object.assign(e.xenv, { KUN_POOL_URL: g.url });
    assert.equal(e.run("run", "draft", ID).status, 0);
    const log = g.log();
    assert.deepEqual(log.map((l) => l.model), ["m/one", "m/two"]); assert.ok(log.every((l) => !l.hasTools && !/مازن|الطيب/.test(l.text)));
    const c = e.cases()[0];
    assert.equal(c.stage, "send"); assert.equal(c.lane, "human");
    assert.equal(fs.readFileSync(c.draftPath, "utf8").trim(), "أهلا بـ مازن الطيب، افتح صفحة الدخول من الرابط");
    assert.equal(fs.statSync(c.draftPath).mode & 0o777, 0o600);
    assert.equal(e.meta()[ID].openModel, "m/two"); assert.equal(e.kcalls().length, 0);
    assert.ok(!e.patches().length, "nothing is sent");
  } finally { g.stop(); }
});

test("draft: on a report door the unmasked draft may not carry the asker's name; an unknown tag is rejected on any door", async () => {
  const g = await gateway({ "*": { content: "أهلا [STUDENT_1] افتح صفحة الدخول" } });
  try {
    const e = env({ intake: true, door: "report", stage: "draft", rawText: "مازن الطيب لا يستطيع الدخول" });
    Object.assign(e.xenv, { KUN_POOL_URL: g.url });
    e.run("run", "draft", ID);
    const c = e.cases()[0];
    assert.equal(c.stage, "draft"); assert.equal(c.waitingOn, "human"); assert.match(e.meta()[ID].note, /draft rejected: scrub name/);
    g.set({ "*": { content: "أهلا [STUDENT_9] افتح صفحة الدخول" } });
    const w = env({ intake: true, door: "whatsapp", stage: "draft", rawText: "مازن الطيب لا يستطيع الدخول" });
    Object.assign(w.xenv, { KUN_POOL_URL: g.url });
    w.run("run", "draft", ID);
    assert.equal(w.cases()[0].waitingOn, "human"); assert.match(w.meta()[ID].note, /tag not in the case map \(\[STUDENT_9\]\)/); assert.equal(w.cases()[0].stage, "draft");
  } finally { g.stop(); }
});

test("open models off: the case waits for a person and nothing reaches the pool", async () => {
  const g = await gateway({ "*": { content: "x" } });
  try {
    const e = env({ intake: true, door: "whatsapp", stage: "draft", rawText: "مازن الطيب", openOn: false });
    Object.assign(e.xenv, { KUN_POOL_URL: g.url });
    e.run("run", "draft", ID);
    assert.equal(g.log().length, 0); assert.equal(e.cases()[0].waitingOn, "human"); assert.match(e.meta()[ID].note, /open models are off/); assert.equal(e.kcalls().length, 0);
  } finally { g.stop(); }
});

test("open lane fails closed: no roster, or every model failing, waits for a person and spends nothing", async () => {
  const g = await gateway({ "*": { content: "x" } });
  try {
    const e = env({ intake: true, door: "whatsapp", stage: "draft", rawText: "مازن الطيب", people: [] });
    Object.assign(e.xenv, { KUN_POOL_URL: g.url });
    e.run("run", "draft", ID);
    assert.equal(g.log().length, 0, "nothing reached the pool");
    assert.equal(e.cases()[0].waitingOn, "human"); assert.match(e.meta()[ID].note, /masking failed \(roster unavailable/);
    assert.equal(fs.existsSync(outbox(e, ID + "-draft-prompt.md")), false, "no prompt file when masking failed");
    g.set({ "*": { status: 429 } });
    const f = env({ intake: true, door: "whatsapp", stage: "draft", rawText: "مازن الطيب" });
    Object.assign(f.xenv, { KUN_POOL_URL: g.url });
    f.run("run", "draft", ID);
    assert.equal(g.log().length, 2); assert.equal(f.cases()[0].waitingOn, "human"); assert.match(f.meta()[ID].note, /failed on open: every open model failed/);
    assert.equal(f.kcalls().length, 0, "no silent switch to a paid model");
  } finally { g.stop(); }
});

test("draft without intake or live is a dry run on advance: no pool call", async () => {
  const g = await gateway({ "*": { content: "x" } });
  try {
    const e = env({ intake: false, door: "whatsapp", stage: "draft" });
    Object.assign(e.xenv, { KUN_POOL_URL: g.url });
    const r = e.run("ingest", "--no-inbox", "--school", "alabidae");
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(g.log().length, 0); assert.match(r.stdout, /dry-run - would run on open/);
  } finally { g.stop(); }
});

// ── health, cursor, lock, catch-up ───────────────────────────────────────────────────────────
const cursorOf = (e) => path.join(e.home, ".cache/support/alabidae/cursor.json");
const nowS = () => Math.floor(Date.now() / 1000);

test("ingest: macOS denies the WhatsApp store -> health says no-access, exit 1, the cursor does not move, state is still saved", () => {
  const e = env({ stage: "done", inbox: false });
  const last = nowS() - 7200, cur = { lastTs: last, seen: [1, 2], at: "2026-12-07T10:00:00.000Z", okAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(cursorOf(e)), { recursive: true }); fs.writeFileSync(cursorOf(e), JSON.stringify(cur));
  e.xenv.SQLITE_MODE = "denied";
  const r = e.run("ingest", "--school", "alabidae");
  assert.equal(r.status, 1, r.stdout + r.stderr); assert.match(r.stdout, /cannot read WhatsApp \(no-access\)/); assert.match(r.stdout, /FAILED - whatsapp no-access/);
  assert.deepEqual(JSON.parse(fs.readFileSync(cursorOf(e), "utf8")), cur);
  const h = e.health();
  assert.equal(h.whatsapp.ok, false); assert.equal(h.whatsapp.reason, "no-access"); assert.equal(h.whatsapp.lastMessageAt, new Date(last * 1000).toISOString());
  assert.deepEqual([h.inbox.ok, h.inbox.reason], [true, "off"]); assert.ok(h.whatsapp.at && h.inbox.at);
  assert.ok(JSON.parse(fs.readFileSync(path.join(e.state, "cases.json"), "utf8")).updated, "state saved after the failure");
  assert.ok(!fs.existsSync(path.join(e.state, "ingest.lock")), "lock released");
});

test("ingest: a first run that cannot read creates no cursor; a missing store says missing; any other failure says error", () => {
  const e = env({ stage: "done", inbox: false, waDb: false });
  e.xenv.SQLITE_MODE = "unable";
  const r = e.run("ingest", "--school", "alabidae");
  assert.equal(r.status, 1); assert.equal(e.health().whatsapp.reason, "missing"); assert.equal(e.health().whatsapp.lastMessageAt, null);
  assert.equal(fs.existsSync(cursorOf(e)), false);
  const f = env({ stage: "done", inbox: false }); f.xenv.SQLITE_MODE = "unable";
  f.run("ingest", "--school", "alabidae"); assert.equal(f.health().whatsapp.reason, "no-access"); // the file exists but cannot be opened
  const g = env({ stage: "done", inbox: false }); g.xenv.SQLITE_JSON = "not json";
  g.run("ingest", "--school", "alabidae"); assert.equal(g.health().whatsapp.reason, "error");
});

test("ingest: a healthy read writes health ok and advances the cursor; inbox off is not a failure", () => {
  const e = env({ stage: "done", inbox: false });
  const r = e.run("ingest", "--school", "alabidae");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const h = e.health();
  assert.deepEqual([h.whatsapp.ok, h.whatsapp.reason, h.inbox.ok, h.inbox.reason], [true, null, true, "off"]);
  assert.ok(JSON.parse(fs.readFileSync(cursorOf(e), "utf8")).okAt);
});

test("ingest: a failing inbox exits 1 with reason http, after WhatsApp and state are done", async () => {
  const g = await gateway({ "*": { status: 404 } }); // stands in for the 404 the production inbox returns
  try {
    const e = env({ stage: "done" }); // inbox flag absent = on
    Object.assign(e.xenv, { SUPPORT_INBOX_URL: g.url, SUPPORT_INBOX_TOKEN: "t" });
    const r = e.run("ingest", "--school", "alabidae");
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const h = e.health();
    assert.equal(h.inbox.ok, false); assert.equal(h.inbox.reason, "http"); assert.match(h.inbox.detail, /HTTP 404/); assert.equal(h.whatsapp.ok, true);
    assert.ok(fs.existsSync(cursorOf(e)), "WhatsApp was still read and its cursor saved");
  } finally { g.stop(); }
});

test("ingest lock: a fresh lock means exit 0 with one line and nothing touched; a stale lock (over 15 min) is taken over and released", () => {
  const e = env({ stage: "done", inbox: false });
  const lock = path.join(e.state, "ingest.lock");
  fs.writeFileSync(lock, JSON.stringify({ pid: 4242, at: new Date().toISOString() }));
  const r = e.run("ingest", "--school", "alabidae");
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout.trim().split("\n").length, 1); assert.match(r.stdout, /another run holds the lock/);
  assert.equal(fs.existsSync(path.join(e.state, "health.json")), false);
  assert.ok(fs.existsSync(lock), "the holder's lock is left alone");
  fs.writeFileSync(lock, JSON.stringify({ pid: 4242, at: new Date(Date.now() - 20 * 60000).toISOString() }));
  const s = e.run("ingest", "--school", "alabidae");
  assert.equal(s.status, 0, s.stdout + s.stderr); assert.ok(fs.existsSync(path.join(e.state, "health.json"))); assert.equal(fs.existsSync(lock), false);
});

const rows = (ts) => JSON.stringify([{ id: 91, chat: 6, ts, me: 0, type: 0, sender: "مرسل", text: "ما قادر ادخل بكلمة السر" }]);

test("catch-up: after a gap new asks become waiting cases and nothing is posted, placed, run, drafted or sent", async () => {
  const g = await gateway({ "*": { content: "x" } });
  try {
    const e = env({ stage: "done", inbox: false, trial: true, intake: true, kbAuto: true });
    const fx = path.join(e.root, "gh.json"); fs.writeFileSync(fx, JSON.stringify({ issues: [] }));
    Object.assign(e.xenv, { SUPPORT_GH_FIXTURE: fx, KUN_POOL_URL: g.url, SQLITE_JSON: rows(nowS() - 600) });
    fs.mkdirSync(path.dirname(cursorOf(e)), { recursive: true });
    fs.writeFileSync(cursorOf(e), JSON.stringify({ lastTs: nowS() - 5 * 86400, seen: [], at: new Date().toISOString(), okAt: new Date(Date.now() - 3 * 86400000).toISOString() }));
    const r = e.run("ingest", "--school", "alabidae");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(r.stdout.split("\n").filter((l) => l.startsWith("catch-up:")).length, 1); assert.match(r.stdout, /catch-up: 1 case\(s\) recorded from 1 message\(s\); nothing posted/);
    const c = e.cases().find((x) => x.id !== ID);
    assert.equal(c.stage, "triage"); assert.equal(c.waitingOn, "human"); assert.equal(c.lane, "human");
    const m = e.meta()[c.id]; assert.equal(m.catchUp, true); assert.equal(m.note, "caught up after a gap");
    assert.equal(fs.existsSync(fx + ".posts.jsonl"), false, "no GitHub post (trial is on)");
    assert.equal(fs.existsSync(outbox(e, c.id + "-issue.md")), false, "no work order, not even a dry-run file");
    assert.equal(g.log().length, 0); assert.equal(e.kcalls().length, 0); assert.equal(e.stub().filter((a) => a.includes("kb.ts") && !a.includes("list")).length, 0, "no kb write");
    assert.equal(c.draftPath, null); assert.equal(e.patches().length, 0);
    // sla leaves it alone, and so does advance on the next (non-catch-up) tick even if something sets it back to the agent
    assert.equal(e.run("sla").status, 0); assert.equal(e.meta()[c.id].atRisk, undefined); assert.equal(e.meta()[c.id].slaMisses, undefined);
    const store = JSON.parse(fs.readFileSync(path.join(e.state, "cases.json"), "utf8"));
    const k = store.cases.find((x) => x.id === c.id); k.stage = "draft"; k.waitingOn = "agent"; fs.writeFileSync(path.join(e.state, "cases.json"), JSON.stringify(store));
    const again = e.run("ingest", "--school", "alabidae"); // the cursor is fresh now: a normal tick
    assert.equal(again.status, 0); assert.ok(!/catch-up:/.test(again.stdout)); assert.equal(g.log().length, 0); assert.equal(e.cases().find((x) => x.id === c.id).stage, "draft");
  } finally { g.stop(); }
});

test("catch-up: --catch-up forces it with a fresh cursor; without a gap the same ask is routed as usual", () => {
  const e = env({ stage: "done", inbox: false });
  Object.assign(e.xenv, { SQLITE_JSON: rows(nowS() - 600) });
  fs.mkdirSync(path.dirname(cursorOf(e)), { recursive: true });
  fs.writeFileSync(cursorOf(e), JSON.stringify({ lastTs: nowS() - 3600, seen: [], at: new Date().toISOString(), okAt: new Date().toISOString() }));
  const r = e.run("ingest", "--school", "alabidae", "--catch-up");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(e.cases().find((x) => x.id !== ID).stage, "triage");
  const f = env({ stage: "done", inbox: false });
  Object.assign(f.xenv, { SQLITE_JSON: rows(nowS() - 600) });
  fs.mkdirSync(path.dirname(cursorOf(f)), { recursive: true });
  fs.writeFileSync(cursorOf(f), JSON.stringify({ lastTs: nowS() - 3600, seen: [], at: new Date().toISOString(), okAt: new Date().toISOString() }));
  const n = f.run("ingest", "--school", "alabidae", "--no-advance");
  assert.equal(f.cases().find((x) => x.id !== ID).stage, "diagnose"); assert.ok(!/catch-up:/.test(n.stdout));
});
