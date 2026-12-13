// Tests of auto.mjs: the decision only, never a send. Invented ids and text; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decide, decideVerdict, record, autopilot, REASONS, VERDICT_REASONS } from "./auto.mjs";

const NOW = Date.parse("2026-12-07T12:00:00Z");
const cfg = { subdomain: "demo", replyChat: 6, chats: { admin: 6, teachers: 7 } };
const base = (over = {}) => ({
  case: { id: "case-1", school: "demo" },
  raw: { id: "case-1", chat: "admin", chatId: 6, msgs: [{ ts: NOW / 1000 - 600, voice: false, text: "x" }], answeredBy: null, ...(over.raw || {}) },
  pick: { playbook: "mic-camera", who: null, sure: true, keyword: "mic-camera", ...(over.pick || {}) },
  now: NOW, sentToday: 0, config: { enabled: false }, cfg, meta: {}, ...(over.top || {}),
});
const why = (over) => decide(base(over)).reasons;

test("every condition true = would; the text is the approved reply; shadow while autopilot is off", () => {
  const d = decide(base());
  assert.equal(d.would, true); assert.deepEqual(d.reasons, []); assert.equal(d.playbook, "mic-camera"); assert.equal(d.mode, "shadow");
  assert.match(d.text, /المايك/);
  assert.equal(decide(base({ top: { config: { enabled: true } } })).mode, "live");
  const ia = decide(base({ pick: { playbook: "install-app", keyword: "install-app" } }));
  assert.equal(ia.would, true); assert.match(ia.text, /https:\/\/cdn\.databayt\.org\/balqalam\/app\/demo\/demo\.apk/); assert.doesNotMatch(ia.text, /\[[A-Z_]+\]/);
});

test("each condition alone stops it, with its own fixed word", () => {
  assert.deepEqual(why({ raw: { chat: "teachers", chatId: 7 } }), ["not-reply-chat"]);
  assert.deepEqual(why({ raw: { chat: "door:report", chatId: undefined } }), ["not-reply-chat"]);
  assert.deepEqual(why({ raw: { msgs: [{ ts: NOW / 1000 - 2 * 3600 - 1 }] } }), ["too-old"]);
  assert.deepEqual(why({ raw: { msgs: [{ ts: NOW / 1000 - 7000 }, { ts: NOW / 1000 - 60 }] } }), []); // the oldest message counts: 7000 s < 2 h
  assert.deepEqual(why({ raw: { msgs: [] } }), ["too-old"]); // no time known = too old
  assert.deepEqual(why({ raw: { answeredBy: "us" } }), ["answered"]);
  assert.deepEqual(why({ raw: { answeredBy: "school" } }), ["answered"]);
  assert.deepEqual(why({ raw: { msgs: [{ ts: NOW / 1000 - 60, voice: true, text: "transcript" }] } }), ["voice-or-media"]);
  assert.deepEqual(why({ raw: { media: [{ kind: "image" }] } }), ["voice-or-media"]);
  assert.deepEqual(why({ top: { meta: { catchUp: true } } }), ["caught-up"]);
  assert.deepEqual(why({ pick: { playbook: "sign-in", keyword: "sign-in" } }), ["not-auto"]);
  assert.deepEqual(why({ pick: { playbook: "unknown", keyword: "unknown" } }), ["not-auto"]);
  assert.deepEqual(why({ pick: { keyword: "install-app" } }), ["disagree"]);
  assert.deepEqual(why({ pick: { keyword: null } }), ["disagree"]);
  assert.deepEqual(why({ pick: { sure: false } }), ["unsure"]);
  assert.deepEqual(why({ pick: { sure: "true" } }), ["unsure"]);
  assert.deepEqual(why({ pick: { held: "lane: down", playbook: "unknown" } }), ["held"]);
  assert.deepEqual(why({ top: { sentToday: 5 } }), ["daily-cap"]);
  assert.deepEqual(why({ top: { sentToday: 4 } }), []);
  const d = decide({ ...base(), pick: null }); assert.equal(d.would, false); assert.deepEqual(d.reasons, ["held"]);
  for (const r of ["not-reply-chat", "too-old", "answered", "voice-or-media", "caught-up", "held", "not-auto", "disagree", "unsure", "daily-cap"]) assert.ok(REASONS.includes(r));
});

test("an install-app answer for a school with no subdomain has no reply and does not go", () => {
  const d = decide({ ...base({ pick: { playbook: "install-app", keyword: "install-app" } }), cfg: { ...cfg, subdomain: "" } });
  assert.equal(d.would, false); assert.ok(d.reasons.includes("no-reply"));
});

test("several failures list every word; a door case (inbox) never goes", () => {
  assert.deepEqual(why({ raw: { answeredBy: "us", chat: "teachers", chatId: 7 }, pick: { sure: false } }).sort(), ["answered", "not-reply-chat", "unsure"]);
  const d = decide({ ...base(), case: { id: "c", door: "chatbot" } }); assert.ok(d.reasons.includes("voice-or-media"));
});

test("record appends a line with the case, playbook, reasons and a hash, and never the message text", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-"));
  const d = decide(base());
  const row = record(d, { dir, now: () => NOW });
  record(decide(base({ raw: { answeredBy: "us" } })), { dir, now: () => NOW });
  const lines = fs.readFileSync(path.join(dir, "shadow.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].case, "case-1"); assert.equal(lines[0].playbook, "mic-camera"); assert.equal(lines[0].would, true); assert.equal(lines[0].mode, "shadow");
  assert.match(row.textHash, /^[0-9a-f]{16}$/); assert.equal(lines[0].at, "2026-12-07T12:00:00.000Z"); assert.deepEqual(lines[1].reasons, ["answered"]);
  assert.ok(!fs.readFileSync(path.join(dir, "shadow.jsonl"), "utf8").includes("المايك"), "no message text in the shadow log");
});

test("autopilot reads pack.json and never writes it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "auto-")), f = path.join(dir, "pack.json");
  fs.writeFileSync(f, JSON.stringify({ autopilot: { enabled: true } })); const before = fs.readFileSync(f, "utf8");
  assert.equal(autopilot(f).enabled, true); assert.equal(fs.readFileSync(f, "utf8"), before);
  assert.equal(autopilot(path.join(dir, "missing.json")).enabled, false);
  assert.equal(typeof autopilot().enabled, "boolean"); // the real pack
});

// ── decideVerdict ────────────────────────────────────────────────────────────────────────────
const V = (over = {}) => ({ v: 1, caseId: "case-1", playbook: "mic-camera", finding: "x", reply: "ok", attach: [], fix: null, confidence: 0.9, needsHuman: false, reason: "", ...over });
const vb = (over = {}) => ({
  case: { id: "case-1", school: "demo" },
  raw: { id: "case-1", chat: "admin", chatId: 6, msgs: [{ ts: NOW / 1000 - 600, voice: false, text: "x" }], answeredBy: null, ...(over.raw || {}) },
  verdict: "verdict" in over ? over.verdict : V(),
  now: NOW, sentToday: 0, switchOn: true, config: { enabled: true }, cfg, meta: {}, ...(over.top || {}),
});
const vwhy = (over) => decideVerdict(vb(over)).reasons;
test("decideVerdict: every rule true = would, with the reply and the attachments; live only with the pack AND the switch", () => {
  const d = decideVerdict(vb({ verdict: V({ attach: [{ kind: "guide", slug: "login" }] }) }));
  assert.equal(d.would, true); assert.deepEqual(d.reasons, []); assert.equal(d.mode, "live"); assert.equal(d.text, "ok"); assert.equal(d.attach.length, 1); assert.equal(d.waitReason, null);
  assert.equal(decideVerdict(vb({ top: { switchOn: false } })).mode, "shadow");
  assert.equal(decideVerdict(vb({ top: { config: { enabled: false } } })).mode, "shadow");
  assert.equal(decideVerdict(vb({ top: { switchOn: false } })).would, true, "shadow still decides");
});
test("decideVerdict: each rule alone stops it with its own word", () => {
  assert.deepEqual(vwhy({ raw: { chat: "teachers", chatId: 7 } }), ["not-reply-chat"]);
  assert.deepEqual(vwhy({ raw: { msgs: [{ ts: NOW / 1000 - 2 * 3600 - 1 }] } }), ["too-old"]);
  assert.deepEqual(vwhy({ raw: { msgs: [{ ts: NOW / 1000 - 7000 }] } }), []);
  assert.deepEqual(vwhy({ raw: { answeredBy: "school" } }), ["answered"]);
  assert.deepEqual(vwhy({ top: { meta: { catchUp: true } } }), ["caught-up"]);
  assert.deepEqual(vwhy({ verdict: null }), ["no-verdict"]);
  assert.deepEqual(vwhy({ verdict: V({ caseId: "other" }) }), ["no-verdict"]);
  assert.deepEqual(vwhy({ verdict: V({ needsHuman: true }) }), ["needs-human"]);
  assert.deepEqual(vwhy({ verdict: V({ needsHuman: "false" }) }), ["needs-human"], "only a real false passes");
  assert.deepEqual(vwhy({ verdict: V({ confidence: 0.79 }) }), ["unsure"]);
  assert.deepEqual(vwhy({ verdict: V({ confidence: 0.8 }) }), []);
  assert.deepEqual(vwhy({ verdict: V({ confidence: "0.9" }) }), ["unsure"]);
  assert.deepEqual(vwhy({ verdict: V({ fix: { verb: "place-student", args: {} } }) }), ["fix-pending"]);
  assert.deepEqual(vwhy({ top: { meta: { proposed: { verb: "first-login" } } } }), ["fix-pending"]);
  assert.deepEqual(vwhy({ verdict: V({ reply: "  " }) }), ["no-reply"]);
  assert.deepEqual(vwhy({ top: { sentToday: 20 } }), ["daily-cap"]);
  assert.deepEqual(vwhy({ top: { sentToday: 19 } }), []);
  assert.deepEqual(vwhy({ top: { sentToday: 3, config: { enabled: true, max_auto_per_day: 3 } } }), ["daily-cap"]);
  for (const r of ["not-reply-chat", "too-old", "answered", "caught-up", "no-verdict", "needs-human", "fix-pending", "unsure", "no-reply", "daily-cap"]) assert.ok(VERDICT_REASONS.includes(r));
});
test("decideVerdict: a voice note or media from the asker is NOT a blocker; a door case never goes; several words, one waitReason", () => {
  assert.deepEqual(vwhy({ raw: { msgs: [{ ts: NOW / 1000 - 60, voice: true, text: "transcript" }], media: [{ kind: "image" }] } }), []);
  assert.deepEqual(decideVerdict({ ...vb(), case: { id: "case-1", door: "chatbot" } }).reasons, ["not-reply-chat"]);
  const d = decideVerdict(vb({ raw: { answeredBy: "us" }, verdict: V({ needsHuman: true, confidence: 0.2 }) }));
  assert.deepEqual(d.reasons.sort(), ["answered", "needs-human", "unsure"]); assert.equal(d.waitReason, "answered");
});
test("the old decide() and its words are untouched", () => { assert.ok(REASONS.includes("voice-or-media")); assert.equal(decide(base()).would, true); });
