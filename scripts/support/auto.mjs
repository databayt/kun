#!/usr/bin/env node
// auto.mjs — the automatic-reply DECISION. It decides and records; it NEVER sends (loop.mjs/send.mjs own sending).
//   decide({ case, raw, pick, now, sentToday, config, meta, cfg }) -> { case, would, reasons: [fixed words], playbook, text, mode }
//   record(decision, { dir })  -> appends one line to <stateDir>/shadow.jsonl: case id, playbook, reasons, hash of the text, time. No text.
// `would` is true only when ALL of these hold; every failing one adds its word to `reasons`:
//   not-reply-chat   the question did not come from the school's replyChat (alias admin)
//   too-old          older than 2 hours (the oldest message of the ask), or no time known
//   answered         raw.answeredBy is set
//   voice-or-media   a voice note / its transcript, or any media
//   caught-up        a case caught up after a gap (meta.catchUp / case.catchUp)
//   held             the pick was held (mask or lane failed), or there is no pick
//   not-auto         the playbook is not auto:true (or unknown)
//   disagree         the keyword pick and the model pick are not the same playbook
//   unsure           the model did not say sure:true
//   no-reply         fillReply gave no text, or one with a tag left
//   daily-cap        5 automatic replies already went out today
// config = departments/support/pack.json -> autopilot ({enabled, ...}); read here, never edited. Not enabled = mode "shadow": the decision
// is computed in full and only labelled. `enabled` does not make this module send anything.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { school as schoolCfg, KUN_DIR, stateDir } from "./lib.mjs";
import { playbooks, fillReply } from "./pick.mjs";

export const MAX_AGE_S = 2 * 3600, MAX_PER_DAY = 5;
export const REASONS = ["not-reply-chat", "too-old", "answered", "voice-or-media", "caught-up", "held", "not-auto", "disagree", "unsure", "no-reply", "daily-cap"];

export function autopilot(file = path.join(KUN_DIR, "departments/support/pack.json")) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")).autopilot || { enabled: false }; } catch { return { enabled: false }; }
}

const secs = (v) => (typeof v === "number" ? (v > 1e11 ? v / 1000 : v) : v ? new Date(v).getTime() / 1000 : NaN);
// The oldest time of the ask (seconds). No time = NaN = too old.
const askStart = (c, raw) => Math.min(...[...(raw?.msgs || []).map((m) => secs(m.ts)), secs(raw?.createdAt)].filter((x) => Number.isFinite(x)), Infinity);

export function decide({ case: c = {}, raw = {}, pick = null, now = Date.now(), sentToday = 0, config, meta = {}, cfg } = {}) {
  const sname = c.school || raw.school || "alabidae";
  let school = cfg; if (!school) { try { school = schoolCfg(sname); } catch { school = null; } }
  const conf = config || autopilot(), reasons = [];
  const chatId = raw.chatId ?? (raw.chat && school?.chats ? school.chats[raw.chat] : undefined);
  if (!school || chatId == null || Number(chatId) !== Number(school.replyChat) || raw.chat !== "admin") reasons.push("not-reply-chat");
  const t0 = askStart(c, raw), nowS = secs(now instanceof Date ? now.getTime() : now);
  if (!Number.isFinite(t0) || !Number.isFinite(nowS) || nowS - t0 >= MAX_AGE_S) reasons.push("too-old");
  if (raw.answeredBy) reasons.push("answered");
  if ((raw.msgs || []).some((m) => m.voice || m.media) || raw.voicePending || (raw.media && raw.media.length) || (c.media && c.media.length) || c.door) reasons.push("voice-or-media");
  if (meta.catchUp || c.catchUp || c.meta?.catchUp) reasons.push("caught-up");
  const pb = pick && !pick.held ? playbooks().find((p) => p.id === pick.playbook) : null;
  if (!pick || pick.held) reasons.push("held");
  else {
    if (!pb || !pb.auto) reasons.push("not-auto");
    if (!pick.keyword || pick.keyword !== pick.playbook) reasons.push("disagree");
    if (pick.sure !== true) reasons.push("unsure");
  }
  const text = pb ? fillReply(school || sname, pb.id) : null;
  if (pb && pb.auto && !text) reasons.push("no-reply");
  if ((Number(sentToday) || 0) >= (Number(conf.max_auto_per_day) || MAX_PER_DAY)) reasons.push("daily-cap");
  const would = reasons.length === 0;
  return { case: c.id || raw.id || null, would, reasons, playbook: pb ? pb.id : pick?.playbook || "unknown", text, mode: conf.enabled === true ? "live" : "shadow" };
}

// The shadow log: no message text, only the hash of the text that would have gone out.
export function record(d, { dir = stateDir(), now = Date.now } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const row = { at: new Date(now()).toISOString(), case: d.case, playbook: d.playbook, would: d.would, mode: d.mode, reasons: d.reasons, textHash: d.text ? crypto.createHash("sha256").update(d.text).digest("hex").slice(0, 16) : null };
  fs.appendFileSync(path.join(dir, "shadow.jsonl"), JSON.stringify(row) + "\n");
  return row;
}
