// Subprocess tests of loop.mjs: a temp HOME, KUN_DIR and HOGWARTS_DIR, and `npx` / `hermes` stubs first on PATH.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const LOOP = new URL("./loop.mjs", import.meta.url).pathname;
const ID = "alabidae-20261205-001";

function env({ kbAuto = false, door = "report", stage = "kb" } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "loop-"));
  const home = path.join(root, "home"), kun = path.join(root, "kun"), hog = path.join(root, "hog"), bin = path.join(root, "bin");
  for (const d of [home, bin, path.join(kun, ".claude"), path.join(hog, "src/components/chatbot")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(kun, ".claude/engine.json"), JSON.stringify({ jobs: { $support: { live: false, trial: false, kbAuto, intake: false }, $lanes: {} } }));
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
  const state = path.join(home, ".claude/state/support"), cache = path.join(home, ".cache/support/alabidae");
  fs.mkdirSync(state, { recursive: true }); fs.mkdirSync(path.join(cache, "cases"), { recursive: true });
  const draft = path.join(cache, "draft.txt"); fs.writeFileSync(draft, "reply text\n");
  fs.writeFileSync(path.join(state, "cases.json"), JSON.stringify({ cases: [{ id: ID, school: "alabidae", issue: null, url: null, title: "[login] x", topic: "login", stage, lane: "human", tier: 1, openedAt: "2026-12-05T10:00:00.000Z", slaDueAt: "2026-12-05T10:30:00.000Z", waitingOn: stage === "send" ? "human" : "agent", draftPath: draft, updatedAt: "x", door }] }));
  fs.writeFileSync(path.join(cache, "cases", ID + ".json"), JSON.stringify({ id: ID, school: "alabidae", chat: "door:" + door, door, text: "cannot login", scrubbedText: "cannot login", reply: "reply text", scrubbedReply: "reply text" }));
  const run = (...args) => spawnSync("node", [LOOP, ...args], { encoding: "utf8", timeout: 60000, env: { ...process.env, HOME: home, KUN_DIR: kun, HOGWARTS_DIR: hog, PATH: bin + path.delimiter + process.env.PATH } });
  const stub = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  const cases = () => JSON.parse(fs.readFileSync(path.join(state, "cases.json"), "utf8")).cases;
  return { run, stub, cases };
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

test("send on a report or chatbot door moves the case straight to kb, waiting on the agent", () => {
  for (const door of ["report", "chatbot"]) {
    const e = env({ door, stage: "send" });
    const r = e.run("send", ID);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp("delivery for " + door + " is manual until phase 3b"));
    const [c] = e.cases();
    assert.equal(c.stage, "kb"); assert.equal(c.waitingOn, "agent");
  }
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
