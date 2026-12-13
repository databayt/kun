// loop.mjs tick / brain / auto / followup / trace / auto-switch as subprocesses: a temp HOME, KUN_DIR and HOGWARTS_DIR, a fake kun-claude.sh,
// a fake send.mjs (SUPPORT_SEND_BIN), and sqlite3 / npx stubs first on PATH. Nothing real is touched: no Claude, no WhatsApp, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const LOOP = new URL("./loop.mjs", import.meta.url).pathname;
const REPO = path.resolve(path.dirname(LOOP), "../..");
const ID = "alabidae-20261213-001";
const SECRET = "كلمةسرية";
const nowS = () => Math.floor(Date.now() / 1000);

function env({ pack = false, answer, exit = 0, openedMin = 10, cases, sqlite = "[]", sendResult } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tick-"));
  const home = path.join(root, "home"), kun = path.join(root, "kun"), hog = path.join(root, "hog"), bin = path.join(root, "bin");
  const state = path.join(home, ".claude/state/support"), cache = path.join(home, ".cache/support"), media = path.join(root, "media");
  for (const d of [home, bin, state, path.join(cache, "alabidae/cases"), path.join(kun, ".claude/skills/school-support"), path.join(kun, "departments/support"), path.join(hog, "content/docs-ar/support"), path.join(hog, "src/components/chatbot"), path.join(home, ".claude/bin"), media]) fs.mkdirSync(d, { recursive: true });
  fs.cpSync(path.join(REPO, ".claude/skills/school-support/playbooks"), path.join(kun, ".claude/skills/school-support/playbooks"), { recursive: true });
  fs.copyFileSync(path.join(REPO, "departments/support/voice.md"), path.join(kun, "departments/support/voice.md"));
  fs.writeFileSync(path.join(kun, "departments/support/pack.json"), JSON.stringify({ autopilot: { enabled: pack } }));
  fs.writeFileSync(path.join(kun, ".claude/engine.json"), JSON.stringify({ jobs: { $support: { live: false, trial: false, inbox: false, open: false }, $lanes: {} } }));
  fs.writeFileSync(path.join(hog, "content/docs-ar/support/login.mdx"), "# login"); fs.writeFileSync(path.join(hog, "src/components/chatbot/support-index.json"), "[]");
  fs.writeFileSync(path.join(media, "mic.mp4"), "v");
  const log = (n) => path.join(root, n);
  fs.writeFileSync(path.join(bin, "sqlite3"), `#!/usr/bin/env node\nconsole.log(process.env.SQLITE_JSON || "[]");\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "npx"), `#!/usr/bin/env node\nconst fs=require("fs");const t=JSON.parse(fs.readFileSync(0,"utf8")).texts;const rs=t.map(()=>({ok:true,hits:[]}));console.log(JSON.stringify({ok:true,results:rs}));\n`, { mode: 0o755 });
  // fake kun-claude.sh: logs argv + env, answers the envelope in ANSWER_FILE (exit ANSWER_EXIT)
  const kcjs = path.join(root, "kc.cjs");
  fs.writeFileSync(path.join(home, ".claude/bin/kun-claude.sh"), `exec node ${JSON.stringify(kcjs)} "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(kcjs, `const fs=require("fs");fs.appendFileSync(${JSON.stringify(log("kc.log"))},JSON.stringify({argv:process.argv.slice(2),job:process.env.KUN_JOB,lean:process.env.KUN_LEAN,cwd:process.cwd()})+"\\n");
if(process.env.ANSWER_EXIT&&process.env.ANSWER_EXIT!=="0"){process.exit(Number(process.env.ANSWER_EXIT));}
process.stdout.write(fs.readFileSync(process.env.ANSWER_FILE,"utf8"));\n`);
  // fake send.mjs: logs one record, appends sends.jsonl like the real one, prints the result
  const sendjs = path.join(root, "send.cjs");
  fs.writeFileSync(sendjs, `const fs=require("fs"),path=require("path");const a=process.argv.slice(2);const v=(k)=>{const i=a.indexOf(k);return i>=0?a[i+1]:null};
const file=v("--file"),att=v("--attach");const rec={school:a[0],auto:a.includes("--auto"),case:v("--case"),text:file?fs.readFileSync(file,"utf8"):null,attach:att};
fs.appendFileSync(${JSON.stringify(log("send.log"))},JSON.stringify(rec)+"\\n");
const res=process.env.FAKE_SEND_RESULT?JSON.parse(process.env.FAKE_SEND_RESULT):{ok:true,sent:true,row:77,chat:6,at:new Date().toISOString()};
if(res.sent!==false){fs.mkdirSync(process.env.SUPPORT_STATE_DIR,{recursive:true});fs.appendFileSync(path.join(process.env.SUPPORT_STATE_DIR,"sends.jsonl"),JSON.stringify({at:new Date().toISOString(),case:rec.case,ok:res.ok,sent:res.sent,auto:rec.auto,attach:!!att})+"\\n");}
console.log(JSON.stringify(res));\n`);
  const answerFile = path.join(root, "answer.json");
  const verdictOf = (j) => JSON.stringify({ type: "result", is_error: false, result: JSON.stringify(j), usage: { input_tokens: 10, output_tokens: 5 }, modelUsage: { sonnet: {} } });
  const good = { playbook: "mic-camera", finding: "browser permission", reply: "تمام، اضغطوا الشارة الحمراء فوق وفعّلوا المايك.", attach: [], fix: null, confidence: 0.93, needsHuman: false, reason: "permission" };
  fs.writeFileSync(answerFile, answer === undefined ? verdictOf(good) : typeof answer === "string" ? answer : verdictOf(answer));
  const openedAt = new Date(Date.now() - openedMin * 60000).toISOString();
  fs.writeFileSync(path.join(state, "cases.json"), JSON.stringify({ cases: cases || [{ id: ID, school: "alabidae", title: "t", topic: "mic-camera", stage: "draft", lane: "script", tier: 0, openedAt, waitingOn: "agent", draftPath: null, updatedAt: openedAt, queue: "new", waitReason: null }] }));
  fs.writeFileSync(path.join(cache, "alabidae/cases", ID + ".json"), JSON.stringify({ id: ID, school: "alabidae", chat: "admin", chatId: 6, sender: "invented-sender", text: "المايك ما شغال " + SECRET, msgs: [{ id: 1, ts: nowS() - openedMin * 60, text: "x" }], answeredBy: null, voicePending: false }));
  const base = { HOME: home, KUN_DIR: kun, HOGWARTS_DIR: hog, SUPPORT_STATE_DIR: state, SUPPORT_MEDIA_ROOT: media, SUPPORT_SEND_BIN: sendjs, ANSWER_FILE: answerFile, ANSWER_EXIT: String(exit), SQLITE_JSON: sqlite, PATH: bin + path.delimiter + process.env.PATH, ...(sendResult ? { FAKE_SEND_RESULT: JSON.stringify(sendResult) } : {}) };
  const run = (...args) => { const r = spawnSync("node", [LOOP, ...args], { encoding: "utf8", timeout: 90000, env: { ...process.env, ...base, ...(run.env || {}) } }); const last = (r.stdout || "").trim().split("\n").filter(Boolean).pop() || ""; let j = null; try { j = JSON.parse(last); } catch { /* shown by the assert */ } return { j, status: r.status, stdout: r.stdout, stderr: r.stderr }; };
  const jl = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  return {
    run, root, state, cache, media, verdictOf, good, answerFile,
    c: () => JSON.parse(fs.readFileSync(path.join(state, "cases.json"), "utf8")).cases.find((x) => x.id === ID),
    meta: () => JSON.parse(fs.readFileSync(path.join(state, "cases-meta.json"), "utf8"))[ID] || {},
    setMeta: (fn) => { const f = path.join(state, "cases-meta.json"), m = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {}; fn((m[ID] ||= {})); fs.writeFileSync(f, JSON.stringify(m)); },
    kc: () => jl(log("kc.log")), sends: () => jl(log("send.log")), sendsLog: () => jl(path.join(state, "sends.jsonl")),
    trace: () => jl(path.join(cache, "alabidae/trace", ID + ".jsonl")), verdict: () => JSON.parse(fs.readFileSync(path.join(cache, "alabidae/verdicts", ID + ".json"), "utf8")),
  };
}

test("tick, switch off: the brain runs once through the one door, the decision is shadow, nothing is sent", () => {
  const e = env();
  const r = e.run("tick", "--no-ingest");
  assert.equal(r.status, 0, r.stderr); assert.equal(r.j.ok, true, r.stdout); assert.equal(r.j.brain.ran, 1); assert.equal(r.j.auto.mode, "shadow"); assert.equal(r.j.auto.would, 1); assert.equal(r.j.auto.sent, 0);
  const k = e.kc(); assert.equal(k.length, 1); assert.equal(k[0].job, "support:brain"); assert.equal(k[0].lean, "0"); assert.match(k[0].cwd, /\.lane-cwd$/);
  const a = k[0].argv; assert.equal(a[0], "-p"); assert.equal(a[a.indexOf("--tools") + 1], "Read,Grep,Glob,Bash"); assert.ok(a.includes("--strict-mcp-config"));
  const mcp = JSON.parse(fs.readFileSync(a[a.indexOf("--mcp-config") + 1], "utf8")); assert.deepEqual(Object.keys(mcp.mcpServers), ["hogwarts-support"]);
  assert.deepEqual(e.sends(), []); assert.equal(e.c().queue, "waiting"); assert.equal(e.c().waitReason, "shadow"); assert.equal(e.verdict().playbook, "mic-camera");
  assert.deepEqual(e.trace().map((l) => l.station + ":" + l.outcome), ["understand:thinking", "understand:picked", "check:ok", "answer:reply", "send:shadow"]);
  assert.equal(fs.existsSync(path.join(e.state, "shadow.jsonl")), true); assert.equal(fs.readFileSync(path.join(e.state, "shadow.jsonl"), "utf8").includes(SECRET), false);
  for (const f of [path.join(e.state, "cases.json"), path.join(e.cache, "alabidae/trace", ID + ".jsonl")]) assert.equal(fs.readFileSync(f, "utf8").includes(SECRET), false);
  const r2 = e.run("tick", "--no-ingest"); assert.equal(r2.j.brain.ran, 0, "a decided case is not thought about again"); assert.equal(e.kc().length, 1); assert.equal(e.trace().filter((l) => l.outcome === "shadow").length, 1, "the shadow line once");
});

test("auto-switch: status, on, off; live needs the pack AND the switch", () => {
  const e = env({ pack: true });
  assert.deepEqual(e.run("auto-switch", "status").j, { on: false, enabled: true, mode: "shadow" });
  assert.deepEqual(e.run("auto-switch", "on").j, { on: true, enabled: true, mode: "live" });
  assert.equal(JSON.parse(fs.readFileSync(path.join(e.state, "auto.json"), "utf8")).on, true);
  assert.deepEqual(e.run("auto-switch", "off").j, { on: false, enabled: true, mode: "shadow" });
  const f = env({ pack: false }); f.run("auto-switch", "on"); assert.deepEqual(f.run("auto-switch", "status").j, { on: true, enabled: false, mode: "shadow" });
  assert.equal(f.run("auto-switch", "bogus").status, 2);
});

test("tick, live: one automatic send (--auto, the verdict's text), then the guide link on the next run, then the follow-up once, then a yes closes it", () => {
  const e = env({ pack: true, answer: undefined });
  fs.writeFileSync(e.answerFile, e.verdictOf({ ...e.good, attach: [{ kind: "guide", slug: "login" }, { kind: "video", path: path.join(e.media, "mic.mp4") }] }));
  e.run("auto-switch", "on");
  let r = e.run("tick", "--no-ingest");
  assert.equal(r.j.auto.mode, "live"); assert.equal(r.j.auto.sent, 1); assert.equal(e.sends().length, 1);
  assert.deepEqual({ auto: e.sends()[0].auto, case: e.sends()[0].case, school: e.sends()[0].school }, { auto: true, case: ID, school: "alabidae" }); assert.match(e.sends()[0].text, /المايك/);
  assert.equal(e.c().queue, "sent"); assert.equal(e.c().waitReason, null); assert.equal(e.meta().attachPending.length, 2); assert.ok(e.meta().sentAt);
  assert.deepEqual(e.trace().at(-1), { ...e.trace().at(-1), station: "send", outcome: "sent", reason: "auto" });
  r = e.run("tick", "--no-ingest"); assert.equal(e.sends().length, 2); assert.equal(e.sends()[1].text.trim(), "https://alabidae.balqalam.com/docs/support/login"); assert.equal(e.meta().attachPending.length, 1);
  r = e.run("tick", "--no-ingest"); assert.equal(e.sends().length, 3); assert.equal(e.sends()[2].attach, fs.realpathSync(path.join(e.media, "mic.mp4"))); assert.equal(e.meta().attachPending, undefined);
  r = e.run("tick", "--no-ingest"); assert.equal(e.sends().length, 3, "too early for the follow-up");
  e.setMeta((m) => { m.sentAt = new Date(Date.now() - 100 * 60000).toISOString(); });
  r = e.run("tick", "--no-ingest"); assert.equal(e.sends().length, 4); assert.equal(e.sends()[3].text.trim(), "اشتغل معاك؟ 🙏"); assert.equal(e.c().queue, "followup");
  r = e.run("tick", "--no-ingest"); assert.equal(e.sends().length, 4, "one follow-up per case");
  // the school says it works
  const yes = JSON.stringify([{ id: 9, chat: 6, ts: nowS() + 5, me: 0, type: 0, sender: "someone", text: "ايوه اشتغل شكرا" }]);
  e.run.env = { SQLITE_JSON: yes }; r = e.run("followup"); e.run.env = null;
  assert.equal(r.j.closed, 1); assert.equal(e.c().queue, "done"); assert.ok(e.trace().some((l) => l.station === "keep" && l.outcome === "yes"));
  const rows = e.trace(); assert.ok(rows.some((l) => l.station === "followup" && l.outcome === "sent"));
});

test("auto: a reply that needs a person, has a fix, or is unsure is never sent, even live", () => {
  for (const [over, why] of [[{ needsHuman: true, reply: "" }, "needs-human"], [{ confidence: 0.6 }, "unsure"], [{ playbook: "make-admin", fix: { verb: "set-role", args: {} } }, "fix-pending"]]) {
    const e = env({ pack: true }); fs.writeFileSync(e.answerFile, e.verdictOf({ ...e.good, ...over })); e.run("auto-switch", "on");
    const r = e.run("tick", "--no-ingest"); assert.equal(r.j.auto.sent, 0); assert.deepEqual(e.sends(), []); assert.equal(e.c().waitReason, why);
  }
});

test("auto: the daily cap, someone else answering first, and a refused press (mac busy) hold the reply", () => {
  let e = env({ pack: true }); e.run("auto-switch", "on");
  const lines = Array.from({ length: 20 }, (_, i) => JSON.stringify({ at: new Date().toISOString(), case: "other-" + i, auto: true, sent: true })).join("\n") + "\n";
  fs.writeFileSync(path.join(e.state, "sends.jsonl"), lines);
  e.run("tick", "--no-ingest"); assert.deepEqual(e.sends(), []); assert.equal(e.c().waitReason, "daily-cap");
  e = env({ pack: true, sqlite: JSON.stringify([{ id: 5, chat: 6, ts: nowS() - 60, me: 1, type: 0, sender: "me", text: "answered by hand" }]) }); e.run("auto-switch", "on");
  e.run("tick", "--no-ingest"); assert.deepEqual(e.sends(), []); assert.equal(e.c().queue, "done"); assert.equal(e.c().waitReason, "answered");
  e = env({ pack: true, sendResult: { ok: false, sent: false, reason: "user-active", detail: "idle" } }); e.run("auto-switch", "on");
  e.run("tick", "--no-ingest"); assert.equal(e.sends().length, 1); assert.equal(e.c().queue, "waiting"); assert.equal(e.c().waitReason, "mac-busy"); assert.equal(e.meta().sendUnknown, undefined);
  e.run.env = { FAKE_SEND_RESULT: JSON.stringify({ ok: true, sent: true, row: 3, chat: 6, at: new Date().toISOString() }) }; e.run("tick", "--no-ingest"); assert.equal(e.c().queue, "sent", "tried again next run");
});

test("auto: an unknown send parks the case and is never repeated", () => {
  const e = env({ pack: true, sendResult: { ok: false, sent: "unknown", reason: "row-not-confirmed", detail: "x" } }); e.run("auto-switch", "on");
  e.run("tick", "--no-ingest"); assert.equal(e.sends().length, 1); assert.equal(e.c().waitReason, "needs-human"); assert.equal(e.meta().sendUnknown.reason, "row-not-confirmed");
  e.run("tick", "--no-ingest"); e.run("auto"); assert.equal(e.sends().length, 1);
});

test("tick never throws: a failed brain and a failed ingest are in the JSON line, the other stages still run, exit 0", () => {
  const e = env({ exit: 1 });
  let r = e.run("tick", "--no-ingest"); assert.equal(r.status, 0); assert.equal(r.j.ok, false); assert.deepEqual(r.j.errors, ["brain"]); assert.equal(r.j.brain.results[0].ok, false); assert.ok(r.j.auto && r.j.followup); assert.equal(e.c().queue, "new");
  { const f0 = path.join(e.state, "cases.json"), j = JSON.parse(fs.readFileSync(f0, "utf8")); j.cases[0].brainRetryAt = null; fs.writeFileSync(f0, JSON.stringify(j)); }
  r = e.run("tick", "--no-ingest"); assert.equal(e.c().queue, "waiting"); assert.equal(e.c().waitReason, "brain-failed");
  const f = env({ exit: 75 }); r = f.run("tick", "--no-ingest"); assert.equal(f.c().queue, "new"); assert.equal(f.c().waitReason, "capped"); assert.equal(r.status, 0);
  const g = env(); g.run.env = { SQLITE_MODE: "x" }; const ing = g.run("tick", "--no-inbox", "--no-read", "--no-classify", "--no-ship"); assert.equal(ing.status, 0); assert.ok(ing.j && ing.j.ingest, "an ingest stage is reported: " + ing.stdout.slice(-300));
});

test("tick: an old, answered or caught-up case never reaches Claude; a held tick lock skips; a voice case waits", () => {
  let e = env({ openedMin: 180 }); let r = e.run("tick", "--no-ingest"); assert.equal(e.kc().length, 0); assert.equal(e.c().waitReason, "too-old"); assert.equal(r.j.brain.parked, 1);
  e = env(); e.setMeta((m) => { m.catchUp = true; }); e.run("brain"); assert.equal(e.kc().length, 0); assert.equal(e.c().waitReason, "caught-up");
  e = env(); fs.writeFileSync(path.join(e.cache, "alabidae/cases", ID + ".json"), JSON.stringify({ id: ID, school: "alabidae", chat: "admin", chatId: 6, text: "", msgs: [], voicePending: true })); e.run("brain"); assert.equal(e.kc().length, 0); assert.equal(e.c().queue, "new");
  e = env(); fs.writeFileSync(path.join(e.state, "tick.lock"), JSON.stringify({ pid: 1, at: new Date().toISOString() })); r = e.run("tick", "--no-ingest"); assert.equal(r.j.skipped, "tick-running"); assert.equal(e.kc().length, 0);
  e = env({ cases: [{ id: ID, school: "alabidae", openedAt: new Date().toISOString(), stage: "ingest", queue: "new", door: "chatbot" }] }); e.run("brain"); assert.equal(e.kc().length, 0, "a door case is not the brain's");
});

test("brain --case and --dry-run; auto --dry-run; trace; followup --dry-run", () => {
  const e = env();
  let r = e.run("brain", "--dry-run"); assert.equal(r.j.ran, 1); assert.equal(e.kc().length, 0); assert.equal(e.c().queue, "new");
  r = e.run("brain", "--case", ID); assert.equal(r.j.ok, true); assert.equal(r.j.results[0].playbook, "mic-camera"); assert.equal(e.kc().length, 1);
  assert.equal(e.run("brain", "--case", "alabidae-nope").j.ok, false);
  r = e.run("auto", "--dry-run"); assert.equal(r.j.decided, 1); assert.equal(r.j.decisions[0].would, true); assert.equal(e.c().waitReason, null, "a dry run writes nothing");
  r = e.run("trace", ID); assert.equal(r.j.case, ID); assert.ok(r.j.lines.length >= 4); assert.equal(JSON.stringify(r.j).includes(SECRET), false);
  assert.deepEqual(e.run("trace", "alabidae-none").j, { case: "alabidae-none", lines: [] });
  assert.equal(e.run("followup", "--dry-run").j.ok, true);
});

test("a person's `send --go` leaves the verdict's attachments pending; preview lists them", () => {
  const e = env(); fs.writeFileSync(e.answerFile, e.verdictOf({ ...e.good, confidence: 0.5, attach: [{ kind: "guide", slug: "login" }] }));
  e.run("brain", "--case", ID);
  const pv = e.run("send", ID); assert.equal(pv.j.preview, true, pv.stdout + pv.stderr); assert.deepEqual(pv.j.attach, [{ kind: "guide", slug: "login" }]);
  const go = e.run("send", ID, "--go", "--expect", pv.j.hash); assert.equal(go.j.sent, true, go.stdout + go.stderr); assert.deepEqual(go.j.attachments, { pending: 1 });
  assert.equal(e.c().queue, "sent"); assert.equal(e.meta().attachPending[0].slug, "login");
  assert.equal(e.sends().length, 2, "the preview's --check and the send"); assert.equal(e.sends().at(-1).auto, false, "a person's send is not --auto");
});
