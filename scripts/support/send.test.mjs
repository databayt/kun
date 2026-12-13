// send.mjs against a fake driver and a fake database: no WhatsApp, no screen, no real names (all invented).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runSend, checkText, norm, REASONS, checkAttach, isMediaRow } from "./send.mjs";

const CFG = { name: "demo", replyChat: 6, readOnlyChats: [7] };
const TEXT = "Please open the login page and tap the green button.";
const MARK = "‎"; // WhatsApp wraps titles in direction marks
let state;
beforeEach(() => { state = fs.mkdtempSync(path.join(os.tmpdir(), "send-")); process.env.SUPPORT_STATE_DIR = state; });

// A fake Mac. open = the title shown; composer = its text; shows = what the "press" does to the database.
function mac(o = {}) {
  const s = { open: MARK + "Room Alpha" + MARK, comp: "", calls: [], rows: [], max: 100, ...o };
  const act = (n) => s.calls.push(n);
  const d = {
    s,
    locked: () => !!s.locked, idle: () => (s.idles ? s.idles.shift() : s.idle ?? 500), running: () => s.running ?? true, front: () => s.front ?? "net.whatsapp.WhatsApp",
    openTitle: () => (s.titleErr ? { ok: false, error: "x" } : { ok: true, title: s.open }),
    composer: () => (s.compErr ? { ok: false, error: "x" } : { ok: true, empty: s.comp === "", text: s.comp }),
    openChat: (t) => { act("openChat"); if (s.cantOpen) return { ok: false, matches: 0 }; s.open = MARK + t + MARK; return { ok: true }; },
    fill: (t) => { act("fill"); if (s.fillFails) return { ok: false }; s.comp = s.mangle ? t + " extra" : t; return { ok: true, method: "ax" }; },
    clear: () => { act("clear"); s.comp = ""; },
    submit: () => { act("submit"); s.sentText = s.comp; s.comp = ""; s.afterSubmit?.(); return { ok: true }; },
    ownEventAt: () => s.own ?? null,
    fillFile: (f) => { act("fillFile"); if (s.fileFails) return { ok: false }; s.file = f; return { ok: true }; },
    previewReady: () => (s.pvNever ? false : !!s.file),
    cancel: () => { act("cancel"); s.file = null; },
  };
  return d;
}
function db(d, o = {}) {
  return {
    titles: () => o.titles || [{ pk: 6, name: MARK + "Room Alpha" }, { pk: 7, name: "Room Beta" }, { pk: 9, name: "Room Gamma" }],
    maxMine: () => d.s.max,
    mineAfter: () => (o.rows ? o.rows(d) : d.s.sentText ? [{ pk: d.s.max + 1, chat: 6, text: "  " + d.s.sentText.replace(/ /g, "  ") + "\n" }] : []),
  };
}
const go = (d, o = {}, extra = {}) => runSend({ cfg: CFG, text: TEXT, driver: d, db: db(d, o), confirmMs: 0, pollMs: 0, openWaitMs: 0, sleep: async () => {}, ...extra });
const actions = (d) => d.s.calls;
const sends = () => fs.readFileSync(path.join(state, "sends.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

test("text checks: empty, too long, unfilled tag, pin-like; plain text passes", () => {
  assert.equal(checkText("   ")[0], "empty-text");
  assert.equal(checkText("x".repeat(2001))[0], "too-long");
  assert.equal(checkText("x".repeat(2000)), null);
  for (const t of ["Hello [STUDENT_1] ok", "Get it at [APP_LINK]", "Hi {{NAME}}"]) assert.equal(checkText(t)[0], "unfilled-tag", t);
  for (const t of ["رمز الدخول 4821", "your PIN is 123456 now", "كلمة المرور: 9087", "4821 هو الرمز", "الرقم السري ٣٤٥٦"]) assert.equal(checkText(t)[0], "pin-like", t);
  for (const t of ["الفصل 3 في الساعة 2025", "call 1234567 later", TEXT]) assert.equal(checkText(t), null, t);
});
test("every reason the code returns is in the exported list", () => {
  const src = fs.readFileSync(new URL("./send.mjs", import.meta.url), "utf8");
  for (const m of src.matchAll(/bad\("([a-z-]+)"/g)) assert.ok(REASONS.includes(m[1]), m[1]);
});

test("right chat open, empty composer: pasted once, the row is confirmed", async () => {
  const d = mac(); const r = await go(d);
  assert.deepEqual({ ok: r.ok, sent: r.sent, row: r.row, chat: r.chat }, { ok: true, sent: true, row: 101, chat: 6 });
  assert.match(r.at, /^\d{4}-/); assert.deepEqual(actions(d), ["fill", "submit"]);
  const [l] = sends(); assert.equal(l.ok, true); assert.equal(l.row, 101); assert.equal(JSON.stringify(l).includes("login"), false); // no text in the log
});
test("another chat open: it is selected through the list, the title is re-read, then sent", async () => {
  const d = mac({ open: "Room Beta" }); const r = await go(d);
  assert.equal(r.sent, true); assert.deepEqual(actions(d), ["openChat", "fill", "submit"]);
});
test("another chat open under --auto: refused, nothing selected", async () => {
  const d = mac({ open: "Room Beta" }); const r = await go(d, {}, { auto: true });
  assert.equal(r.reason, "wrong-chat-open"); assert.deepEqual(actions(d), []);
});
test("the list cannot open the chat: refused, nothing typed", async () => {
  const d = mac({ open: "Room Beta", cantOpen: true }); const r = await go(d);
  assert.equal(r.reason, "cannot-open-chat"); assert.deepEqual(actions(d), ["openChat"]);
});
test("selecting lands on another chat: refused, nothing typed", async () => {
  const d = mac({ open: "Room Beta" }); d.openChat = () => { d.s.calls.push("openChat"); return { ok: true }; };
  const r = await go(d); assert.equal(r.reason, "wrong-chat-open"); assert.deepEqual(actions(d), ["openChat"]);
});
test("composer not empty: refused, nothing typed", async () => {
  const d = mac({ comp: "half a draft" }); const r = await go(d);
  assert.equal(r.reason, "composer-not-empty"); assert.equal(r.sent, false); assert.deepEqual(actions(d), []);
});
test("locked, user active, WhatsApp not running: refused before any action", async () => {
  for (const [o, reason] of [[{ locked: true }, "locked"], [{ idle: 30 }, "user-active"], [{ running: false }, "not-running"]]) {
    const d = mac(o); const r = await go(d); assert.equal(r.reason, reason); assert.equal(r.sent, false); assert.deepEqual(actions(d), []);
  }
});
test("idle is exactly the constant: 120 passes, 119 does not", async () => {
  assert.equal((await go(mac({ idle: 120 }))).sent, true);
  assert.equal((await go(mac({ idle: 119 }))).reason, "user-active");
});
test("header or composer unreadable: cannot-read-title / cannot-read-composer, nothing sent", async () => {
  let d = mac({ titleErr: true }); assert.equal((await go(d)).reason, "cannot-read-title"); assert.deepEqual(actions(d), []);
  d = mac({ compErr: true }); assert.equal((await go(d)).reason, "cannot-read-composer"); assert.deepEqual(actions(d), []);
});
test("two chats share the title: refused; no title in the database: refused", async () => {
  let d = mac(); let r = await go(d, { titles: [{ pk: 6, name: MARK + "Room Alpha" }, { pk: 9, name: "Room Alpha" + MARK }] });
  assert.equal(r.reason, "duplicate-title"); assert.deepEqual(actions(d), []);
  d = mac(); r = await go(d, { titles: [{ pk: 9, name: "Room Alpha" }] }); assert.equal(r.reason, "no-chat-title");
});
test("replyChat in readOnlyChats is refused; the chat can only be replyChat", async () => {
  const d = mac(); const r = await runSend({ cfg: { ...CFG, replyChat: 7 }, text: TEXT, driver: d, db: db(d), confirmMs: 0 });
  assert.equal(r.reason, "read-only-chat"); assert.deepEqual(actions(d), []);
});
test("unfilled tag and pin in the text: refused before any driver call", async () => {
  for (const [t, reason] of [["Hi [STUDENT_1]", "unfilled-tag"], ["رمز 4821", "pin-like"], ["", "empty-text"]]) {
    const d = mac(); const r = await runSend({ cfg: CFG, text: t, driver: d, db: db(d), confirmMs: 0 });
    assert.equal(r.reason, reason); assert.deepEqual(actions(d), []);
  }
});
test("no row appears: sent unknown, the press happened exactly once, no retry", async () => {
  const d = mac(); const r = await go(d, { rows: () => [] });
  assert.equal(r.ok, false); assert.equal(r.sent, "unknown"); assert.equal(r.reason, "row-not-confirmed");
  assert.equal(actions(d).filter((a) => a === "submit").length, 1); assert.equal(actions(d).filter((a) => a === "fill").length, 1);
  assert.equal(sends().at(-1).sent, "unknown");
});
test("the row shows up late: still confirmed by polling", async () => {
  const d = mac(); let n = 0;
  const r = await go(d, { rows: () => (++n < 3 ? [] : [{ pk: 105, chat: 6, text: TEXT }]) }, { confirmMs: 60000, sleep: async () => {} });
  assert.equal(r.sent, true); assert.equal(r.row, 105);
});
test("our text lands in another chat: wrong-chat, unknown, loud", async () => {
  const d = mac(); const r = await go(d, { rows: () => [{ pk: 150, chat: 9, text: TEXT }] });
  assert.equal(r.reason, "wrong-chat"); assert.equal(r.sent, "unknown"); assert.equal(r.row, 150); assert.match(r.detail, /chat 9/);
});
test("a different message from us in the chat is not our row", async () => {
  const d = mac(); const r = await go(d, { rows: () => [{ pk: 103, chat: 6, text: "something else entirely" }] });
  assert.equal(r.sent, "unknown");
});
test("the composer does not hold exactly our text: not pressed, not cleared", async () => {
  const d = mac({ mangle: true }); const r = await go(d);
  assert.equal(r.reason, "composer-mismatch"); assert.deepEqual(actions(d), ["fill"]); // not exactly ours any more: a person may be typing, leave it
  const e = mac({ fillFails: true }); assert.equal((await go(e)).reason, "fill-failed"); assert.deepEqual(actions(e), ["fill"]);
});
test("the chat changes between fill and press: not pressed, the other chat is left alone", async () => {
  const d = mac(); const orig = d.fill; d.fill = (t) => { const r = orig(t); d.s.open = "Room Beta"; return r; };
  const r = await go(d); assert.equal(r.reason, "title-changed"); assert.equal(actions(d).includes("submit"), false); assert.equal(actions(d).includes("clear"), false, "the composer of another chat is never touched");
});
test("a person moves after our own events: idle below the time since our event = user-active", async () => {
  const own = () => Date.now() - 20000; // idles: the first read is before any event, the second is the last look before the press
  const d = mac({ own: own(), idles: [500, 2] }); const r = await go(d);
  assert.equal(r.reason, "user-active"); assert.equal(actions(d).includes("submit"), false);
  const e = mac({ own: own(), idles: [500, 18] }); assert.equal((await go(e)).sent, true); // only our own paste reset the timer
  const f = mac({ own: own(), idles: [500, 18], front: "com.apple.Safari" }); assert.equal((await go(f)).reason, "user-active");
});
test("lock held: refused with no action; a stale lock is taken over", async () => {
  fs.writeFileSync(path.join(state, "send.lock"), JSON.stringify({ pid: 1, at: new Date().toISOString() }));
  let d = mac(); const r = await go(d); assert.equal(r.reason, "lock-held"); assert.deepEqual(actions(d), []);
  fs.writeFileSync(path.join(state, "send.lock"), JSON.stringify({ pid: 1, at: new Date(Date.now() - 3600e3).toISOString() }));
  d = mac(); assert.equal((await go(d)).sent, true); assert.equal(fs.existsSync(path.join(state, "send.lock")), false);
});
test("--check does every read and zero driver actions, takes no lock, writes no log", async () => {
  for (const open of [MARK + "Room Alpha" + MARK, "Room Beta"]) {
    const d = mac({ open }); const r = await go(d, {}, { check: true });
    assert.equal(r.ok, true); assert.equal(r.sent, false); assert.equal(r.willOpen, open === "Room Beta"); assert.equal(r.chatTitle, MARK + "Room Alpha");
    assert.deepEqual(actions(d), []);
  }
  assert.equal(fs.existsSync(path.join(state, "send.lock")), false); assert.equal(fs.existsSync(path.join(state, "sends.jsonl")), false);
  const bad = mac({ comp: "draft" }); assert.equal((await go(bad, {}, { check: true })).reason, "composer-not-empty");
  const lk = mac({ locked: true }); assert.equal((await go(lk, {}, { check: true })).reason, "locked");
  assert.equal((await go(mac({ open: "Room Beta" }), {}, { check: true, auto: true })).reason, "wrong-chat-open");
});
test("norm strips marks and folds whitespace", () => { assert.equal(norm(MARK + " a \n b " + MARK), "a b"); });

test("a person comes back after the fill: our own text is taken out of our own chat, nothing is pressed", async () => {
  const d = mac({ idles: [500, 1] });
  const r = await go(d); assert.equal(r.reason, "user-active"); assert.equal(r.sent, false); assert.deepEqual(actions(d), ["fill", "clear"]); assert.equal(d.s.comp, "");
});

// ── --attach ─────────────────────────────────────────────────────────────────────────────────
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "media-"));
fs.writeFileSync(path.join(ROOT, "how-to.mp4"), "v"); fs.writeFileSync(path.join(ROOT, "note.pdf"), "p"); fs.writeFileSync(path.join(ROOT, "empty.png"), ""); fs.writeFileSync(path.join(ROOT, "x.exe"), "x");
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), "outside-")); fs.writeFileSync(path.join(OUT, "secret.png"), "s"); fs.symlinkSync(path.join(OUT, "secret.png"), path.join(ROOT, "link.png"));
const att = (d, file, o = {}, extra = {}) => runSend({ cfg: CFG, text: "", attach: file, attachRoots: [ROOT], driver: d, db: db(d, o), confirmMs: 0, pollMs: 0, openWaitMs: 0, previewMs: 0, sleep: async () => {}, ...extra });
const mediaRow = (pk, chat, type = 2, media = 1) => ({ pk, chat, text: "", type, media });

test("checkAttach: allowlist, extension, existence, symlink escape, relative path", () => {
  const ok = (f) => checkAttach("demo", f, { roots: [ROOT] });
  assert.equal(ok(path.join(ROOT, "how-to.mp4")).ok, true);
  assert.equal(ok(path.join(ROOT, "how-to.mp4")).file, fs.realpathSync(path.join(ROOT, "how-to.mp4")));
  assert.equal(ok(path.join(ROOT, "missing.mp4")).reason, "attach-missing");
  assert.equal(ok(path.join(ROOT, "empty.png")).reason, "attach-missing");
  assert.equal(ok(path.join(ROOT, "x.exe")).reason, "attach-not-allowed");
  assert.equal(ok(path.join(ROOT, "link.png")).reason, "attach-not-allowed", "a symlink out of the root");
  assert.equal(ok(path.join(OUT, "secret.png")).reason, "attach-not-allowed");
  assert.equal(ok(path.join(ROOT, "..", "etc", "passwd.png")).reason, "attach-not-allowed");
  assert.equal(ok("how-to.mp4").reason, "attach-not-allowed");
  assert.equal(ok(ROOT + "-evil/how-to.mp4").reason, "attach-not-allowed", "a sibling folder sharing the prefix");
  assert.equal(isMediaRow({ type: 0, media: 1 }), false, "a text row with a link preview is not media");
  assert.equal(isMediaRow({ type: 2, media: 1 }), true);
});
test("attach: the file is pasted once, the media row in the reply chat confirms it", async () => {
  const d = mac(); const r = await att(d, path.join(ROOT, "how-to.mp4"), { rows: () => [mediaRow(101, 6)] });
  assert.deepEqual({ ok: r.ok, sent: r.sent, row: r.row, chat: r.chat }, { ok: true, sent: true, row: 101, chat: 6 });
  assert.deepEqual(actions(d), ["fillFile", "submit"]); assert.equal(d.s.file, fs.realpathSync(path.join(ROOT, "how-to.mp4")));
  const l = sends().at(-1); assert.equal(l.attach, true); assert.equal(JSON.stringify(l).includes("how-to"), false);
});
test("attach: another chat open is selected first; --auto refuses to", async () => {
  const d = mac({ open: "Room Beta" }); assert.equal((await att(d, path.join(ROOT, "note.pdf"), { rows: () => [mediaRow(102, 6, 8)] })).sent, true); assert.deepEqual(actions(d), ["openChat", "fillFile", "submit"]);
  const e = mac({ open: "Room Beta" }); assert.equal((await att(e, path.join(ROOT, "note.pdf"), {}, { auto: true })).reason, "wrong-chat-open"); assert.deepEqual(actions(e), []);
});
test("attach: missing, not allowed, bad extension: refused before any driver call", async () => {
  for (const [f, reason] of [[path.join(ROOT, "nope.mp4"), "attach-missing"], [path.join(OUT, "secret.png"), "attach-not-allowed"], [path.join(ROOT, "x.exe"), "attach-not-allowed"]]) {
    const d = mac(); const r = await att(d, f); assert.equal(r.reason, reason); assert.equal(r.sent, false); assert.deepEqual(actions(d), []);
  }
});
test("attach: no preview appears: the preview is closed, nothing is pressed", async () => {
  const d = mac({ pvNever: true }); const r = await att(d, path.join(ROOT, "how-to.mp4"));
  assert.equal(r.reason, "fill-failed"); assert.equal(r.sent, false); assert.deepEqual(actions(d), ["fillFile", "cancel"]);
  const e = mac({ fileFails: true }); assert.equal((await att(e, path.join(ROOT, "how-to.mp4"))).reason, "fill-failed");
});
test("attach: a person comes back before the press: preview closed, not pressed; the same gates as text", async () => {
  const d = mac({ idles: [500, 1] }); const r = await att(d, path.join(ROOT, "how-to.mp4"));
  assert.equal(r.reason, "user-active"); assert.deepEqual(actions(d), ["fillFile", "cancel"]);
  assert.equal((await att(mac({ comp: "draft" }), path.join(ROOT, "how-to.mp4"))).reason, "composer-not-empty");
  assert.equal((await att(mac({ locked: true }), path.join(ROOT, "how-to.mp4"))).reason, "locked");
  const f = mac(); const orig = f.fillFile; f.fillFile = (x) => { const r2 = orig(x); f.s.open = "Room Beta"; return r2; };
  assert.equal((await att(f, path.join(ROOT, "how-to.mp4"))).reason, "title-changed"); assert.equal(actions(f).includes("submit"), false);
});
test("attach: no media row = unknown and one press; a plain text row or a media row in another chat is not confirmation", async () => {
  const d = mac(); const r = await att(d, path.join(ROOT, "how-to.mp4"), { rows: () => [{ pk: 103, chat: 6, text: "hello", type: 0, media: 1 }] });
  assert.equal(r.sent, "unknown"); assert.equal(r.reason, "row-not-confirmed"); assert.equal(actions(d).filter((a) => a === "submit").length, 1);
  const e = mac(); const w = await att(e, path.join(ROOT, "how-to.mp4"), { rows: () => [mediaRow(150, 9)] });
  assert.equal(w.reason, "wrong-chat"); assert.equal(w.sent, "unknown"); assert.equal(w.row, 150);
});
test("attach --check: reads only, no clipboard, no file action", async () => {
  const d = mac(); const r = await att(d, path.join(ROOT, "how-to.mp4"), {}, { check: true });
  assert.equal(r.ok, true); assert.equal(r.check, true); assert.deepEqual(actions(d), []);
  assert.equal((await att(mac(), path.join(ROOT, "nope.mp4"), {}, { check: true })).reason, "attach-missing");
});
