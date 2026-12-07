// Tests of auto.mjs: the decision only, never a send. Invented ids and text; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decide, record, autopilot, REASONS } from "./auto.mjs";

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
