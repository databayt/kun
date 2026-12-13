#!/usr/bin/env node
// send.mjs <school> --file <txt> [--check] [--auto] [--case <id>] — send ONE prepared text to the school's replyChat in WhatsApp
// Desktop on this Mac, and prove it. Prints ONE JSON line:
//   {"ok":true,"sent":true,"row":<Z_PK>,"chat":6,"at":ISO}
//   {"ok":false,"sent":false|"unknown","reason":"<one of REASONS>","detail":"short, never message text"}
// --attach <file> sends ONE file instead of text (mp4 mov png jpg jpeg pdf; only under ~/media/hogwarts/ or ~/.cache/support/<school>/attach/): the file goes on
// the clipboard as a file, Cmd+V into the composer, we wait for the media preview, Return. Same idle / header / composer gates. Confirmed by a new
// ZISFROMME=1 row in the replyChat that is an image, a video or a document (ZMESSAGETYPE 1, 2, 8 with a ZMEDIAITEM); reasons attach-missing / attach-not-allowed.
// --check does every read-only check and never clicks, types, activates a window or touches the clipboard (it still reads the
// Accessibility tree and the database). --auto = unattended caller: never switch chats, only send when the right chat is already open.
// The chat is ALWAYS cfg.replyChat (no flag for another one); a readOnlyChats id is refused. Its exact title comes from WhatsApp's own
// database (ZWACHATSESSION.ZPARTNERNAME, read-only); the open chat's header, read through the macOS Accessibility tree, must equal it.
// After a paste or press, no confirmed row = sent:"unknown" and NEVER a retry (a double message is worse than none).
// Idle: AX calls (read, AXValue set, AXPress) post no HID event and leave the idle timer alone, so the >=120 s idle check before the
// first event stays true until a person touches the Mac; the clipboard fallback and the Return key DO reset it, so once we have posted
// an event the floor becomes "time since our own last event" (idle lower than that = a person moved) and WhatsApp must still be frontmost.
// Accessibility ids used (observed on WhatsApp Desktop, Catalyst): NavigationBar_HeaderViewButton (AXDescription = chat title),
// ChatBar_ComposerTextView (AXTextArea; AXValue nil when empty, AXNumberOfCharacters, AXValue settable), ChatListView_TableView (rows =
// AXButton, AXDescription starts with the title, AXPress). Never fixed coordinates.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync, execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { school, WA_DB, stateDir, cacheRoot, readJson, HOME } from "./lib.mjs";

export const MIN_IDLE = 120, MAX_LEN = 2000, LOCK_STALE_MS = 5 * 60 * 1000;
export const REASONS = ["no-school", "no-text-file", "no-reply-chat", "read-only-chat", "empty-text", "too-long", "unfilled-tag", "pin-like",
  "db-error", "no-chat-title", "duplicate-title", "lock-held", "locked", "user-active", "not-running", "cannot-read-title", "cannot-read-composer",
  "wrong-chat-open", "cannot-open-chat", "composer-not-empty", "title-changed", "fill-failed", "composer-mismatch", "submit-failed",
  "row-not-confirmed", "wrong-chat", "no-access", "no-result", "attach-missing", "attach-not-allowed"];

// Direction marks and zero-width characters WhatsApp puts around titles and text.
export const stripMarks = (s) => String(s ?? "").replace(/[​-‏‪-‮⁦-⁩؜﻿]/g, "");
export const norm = (s) => stripMarks(s).replace(/\s+/g, " ").trim();

const DIG = "[0-9٠-٩]";
const PIN_WORD = "(?:رمز|الرقم السري|كلمة\\s*(?:المرور|السر)|pin|password|passcode)";
const PIN_RE = [new RegExp(PIN_WORD + "[^0-9٠-٩\\n]{0,25}(?<!" + DIG + ")" + DIG + "{4,6}(?!" + DIG + ")", "i"),
  new RegExp("(?<!" + DIG + ")" + DIG + "{4,6}(?!" + DIG + ")[^0-9٠-٩\\n]{0,25}" + PIN_WORD, "i")];
// The text checks, in order. null = fine.
export function checkText(t) {
  const s = String(t ?? "");
  if (!s.trim()) return ["empty-text", "the text is empty"];
  if (s.length > MAX_LEN) return ["too-long", s.length + " chars, limit " + MAX_LEN];
  if (/\[[A-Z][A-Z0-9_]*\]|\{\{[^}]*\}\}/.test(s)) return ["unfilled-tag", "a [TAG] or {{X}} is still in the text"];
  if (PIN_RE.some((re) => re.test(s))) return ["pin-like", "a 4-6 digit code next to a PIN or password word"];
  return null;
}

// ── attachments ────────────────────────────────────────────────────────────────────────────────
export const ATTACH_EXT = [".mp4", ".mov", ".png", ".jpg", ".jpeg", ".pdf"];
export const mediaRoot = () => process.env.SUPPORT_MEDIA_ROOT || path.join(HOME, "media/hogwarts");
export const attachRoots = (sname) => [mediaRoot(), path.join(cacheRoot(), sname, "attach")];
const within = (f, root) => f === root || f.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
// -> {ok:true, file:<real path>} | {ok:false, reason:"attach-missing"|"attach-not-allowed", detail}. The check is on the real path (a symlink out of a root is refused).
export function checkAttach(sname, file, { roots = attachRoots(sname) } = {}) {
  const no = (reason, detail) => ({ ok: false, reason, detail });
  if (typeof file !== "string" || !file || !path.isAbsolute(file)) return no("attach-not-allowed", "the file must be an absolute path");
  const lexical = path.resolve(file);
  if (!roots.some((r) => within(lexical, path.resolve(r)))) return no("attach-not-allowed", "the file is not under an allowed folder");
  if (!ATTACH_EXT.includes(path.extname(lexical).toLowerCase())) return no("attach-not-allowed", "the extension is not one of " + ATTACH_EXT.join(" "));
  let real;
  try { real = fs.realpathSync(lexical); } catch { return no("attach-missing", "the file does not exist"); }
  const realRoots = roots.map((r) => { try { return fs.realpathSync(r); } catch { return path.resolve(r); } });
  if (!realRoots.some((r) => within(real, r))) return no("attach-not-allowed", "the file resolves outside the allowed folders");
  let st; try { st = fs.statSync(real); } catch { return no("attach-missing", "the file cannot be read"); }
  if (!st.isFile() || st.size === 0) return no("attach-missing", "the file is empty or not a file");
  if (st.size > 100 * 1024 * 1024) return no("attach-not-allowed", "the file is over 100 MB");
  return { ok: true, file: real };
}
// A sent image / video / document: its own message type, with a media item.
export const isMediaRow = (r) => !!Number(r.media) && [1, 2, 8].includes(Number(r.type));

// ── WhatsApp's own database, read-only ─────────────────────────────────────────────────────────
const sql = (q) => JSON.parse(execFileSync("sqlite3", ["-readonly", "-json", "file:" + WA_DB + "?mode=ro", q], { encoding: "utf8", maxBuffer: 1 << 26 }) || "[]");
export const realDb = {
  titles: () => sql("select Z_PK pk, coalesce(ZPARTNERNAME,'') name from ZWACHATSESSION"),
  maxMine: () => Number(sql("select coalesce(max(Z_PK),0) m from ZWAMESSAGE where ZISFROMME=1")[0]?.m || 0),
  mineAfter: (pk) => sql("select Z_PK pk, ZCHATSESSION chat, coalesce(ZTEXT,'') text, ZMESSAGETYPE type, case when ZMEDIAITEM is not null then 1 else 0 end media from ZWAMESSAGE where ZISFROMME=1 and Z_PK > " + Number(pk) + " order by Z_PK"),
};

// ── the macOS driver: the only part that touches the screen. Tests inject a fake with the same methods. ─────────
//   reads (also in --check): locked() idle() running() openTitle() composer() front()
//   actions (never in --check): openChat(title) fill(text) clear() submit() ownEventAt()
const SWIFT = String.raw`import Cocoa
import ApplicationServices
import Foundation
let args = CommandLine.arguments
let cmd = args.count > 1 ? args[1] : ""
let pid = args.count > 2 ? (pid_t(args[2]) ?? 0) : 0
let input = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8) ?? ""
func out(_ d: [String: Any]) -> Never { FileHandle.standardOutput.write((String(data: try! JSONSerialization.data(withJSONObject: d), encoding: .utf8)! + "\n").data(using: .utf8)!); exit(0) }
func attr(_ e: AXUIElement, _ a: String) -> AnyObject? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, a as CFString, &v) == .success ? v : nil }
func kids(_ e: AXUIElement) -> [AXUIElement] { (attr(e, "AXChildren") as? [AXUIElement]) ?? [] }
func ident(_ e: AXUIElement) -> String { (attr(e, "AXIdentifier") as? String) ?? "" }
func find(_ e: AXUIElement, _ p: (AXUIElement) -> Bool, _ d: Int = 0) -> AXUIElement? {
  if p(e) { return e }
  if d > 14 { return nil }
  for c in kids(e) { if let r = find(c, p, d + 1) { return r } }
  return nil
}
let marks: Set<UInt32> = [0x200b,0x200c,0x200d,0x200e,0x200f,0x202a,0x202b,0x202c,0x202d,0x202e,0x2066,0x2067,0x2068,0x2069,0x061c,0xfeff]
func strip(_ s: String) -> String { String(String.UnicodeScalarView(s.unicodeScalars.filter { !marks.contains($0.value) })) }
func key(_ code: CGKeyCode, _ flags: CGEventFlags = []) { for down in [true, false] { let e = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)!; e.flags = flags; e.postToPid(pid); usleep(40000) } }
if cmd == "front" { out(["ok": true, "bundle": NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? ""]) }
if !AXIsProcessTrusted() { out(["ok": false, "error": "no-access"]) }
let app = AXUIElementCreateApplication(pid)
var winOpt: AXUIElement? = nil
if let w = attr(app, "AXMainWindow") { winOpt = (w as! AXUIElement) } else if let ws = attr(app, "AXWindows") as? [AXUIElement], let w = ws.first { winOpt = w }
guard let win = winOpt else { out(["ok": false, "error": "no-window"]) }
func composer() -> AXUIElement? { find(win) { ident($0) == "ChatBar_ComposerTextView" } }
switch cmd {
case "title":
  if let h = find(win, { ident($0) == "NavigationBar_HeaderViewButton" }), let t = attr(h, "AXDescription") as? String { out(["ok": true, "title": t]) }
  out(["ok": false, "error": "no-header"])
case "composer":
  guard let c = composer() else { out(["ok": false, "error": "no-composer"]) }
  out(["ok": true, "text": (attr(c, "AXValue") as? String) ?? "", "chars": (attr(c, "AXNumberOfCharacters") as? Int) ?? -1])
case "open":
  guard let list = find(win, { ident($0) == "ChatListView_TableView" }) else { out(["ok": false, "error": "no-list"]) }
  let want = strip(input)
  let rows = kids(list).filter { (attr($0, "AXRole") as? String) == "AXButton" && strip((attr($0, "AXDescription") as? String) ?? "").hasPrefix(want) }
  if rows.count != 1 { out(["ok": false, "error": "rows", "matches": rows.count]) }
  out(["ok": AXUIElementPerformAction(rows[0], "AXPress" as CFString) == .success])
case "fill", "clear":
  guard let c = composer() else { out(["ok": false, "error": "no-composer"]) }
  let text = cmd == "clear" ? "" : input
  _ = AXUIElementSetAttributeValue(c, "AXFocused" as CFString, true as CFTypeRef)
  let r = AXUIElementSetAttributeValue(c, "AXValue" as CFString, text as CFString)
  let back = (attr(c, "AXValue") as? String) ?? ""
  out(["ok": r == .success && back == text])
case "paste":
  guard let c = composer() else { out(["ok": false, "error": "no-composer"]) }
  NSRunningApplication(processIdentifier: pid)?.activate(options: [.activateIgnoringOtherApps]); usleep(400000)
  _ = AXUIElementSetAttributeValue(c, "AXFocused" as CFString, true as CFTypeRef)
  key(9, .maskCommand); out(["ok": true])
case "preview":
  // ready = the media preview replaced the composer, or something named preview / caption is on screen. Identifiers unverified on a real run: the ids command lists them.
  let pv = find(win, { let i = ident($0).lowercased(); return i.contains("preview") || i.contains("caption") || i.contains("mediacompose") }) != nil
  out(["ok": true, "ready": composer() == nil || pv])
case "ids":
  var acc = Set<String>()
  func collect(_ e: AXUIElement, _ d: Int) { let i = ident(e); if !i.isEmpty { acc.insert(i) }; if d > 14 { return }; for c in kids(e) { collect(c, d + 1) } }
  collect(win, 0)
  out(["ok": true, "ids": Array(acc).sorted()])
case "cancel":
  NSRunningApplication(processIdentifier: pid)?.activate(options: [.activateIgnoringOtherApps]); usleep(300000)
  key(53); out(["ok": true])
case "submit":
  guard let c = composer() else { out(["ok": false, "error": "no-composer"]) }
  NSRunningApplication(processIdentifier: pid)?.activate(options: [.activateIgnoringOtherApps]); usleep(400000)
  _ = AXUIElementSetAttributeValue(c, "AXFocused" as CFString, true as CFTypeRef)
  // Only Return sends (seen 2026-12-07): AXPress on ChatBar_SendButton reports success and does nothing, and a scripted click opens "Schedule message".
  key(36); out(["ok": true, "via": "return"])
default: out(["ok": false, "error": "usage"])
}
`;
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export function realDriver() {
  let ownAt = null, bin = null;
  const sh = (c, a, input = "") => spawnSync(c, a, { encoding: "utf8", input, timeout: 15000 });
  const pid = () => (sh("pgrep", ["-x", "WhatsApp"]).stdout || "").trim().split("\n")[0] || "";
  function binary() {
    if (bin) return bin;
    const h = crypto.createHash("sha1").update(SWIFT).digest("hex").slice(0, 8), dir = path.join(cacheRoot(), ".bin");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    bin = path.join(dir, "wa-ax-" + h);
    if (!fs.existsSync(bin)) {
      const src = bin + ".swift"; fs.writeFileSync(src, SWIFT);
      const r = spawnSync("swiftc", ["-O", "-o", bin, src], { encoding: "utf8", timeout: 240000 });
      if (r.status !== 0) { bin = null; throw new Error("swiftc failed: " + (r.stderr || "").split("\n")[0].slice(0, 120)); }
    }
    return bin;
  }
  const ax = (cmd, input = "") => {
    try { const r = sh(binary(), [cmd, pid()], input); return JSON.parse((r.stdout || "").trim().split("\n").pop() || "{}"); } catch (e) { return { ok: false, error: String(e.message).slice(0, 80) }; }
  };
  return {
    locked: () => /CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(sh("ioreg", ["-n", "Root", "-d1", "-a"]).stdout || ""),
    idle: () => { const m = /"HIDIdleTime" = (\d+)/.exec(sh("ioreg", ["-c", "IOHIDSystem"]).stdout || ""); return m ? Number(m[1]) / 1e9 : 0; },
    running: () => !!pid(),
    front: () => ax("front").bundle || "",
    openTitle: () => { const r = ax("title"); return r.ok ? { ok: true, title: r.title } : { ok: false, error: r.error }; },
    composer: () => { const r = ax("composer"); return r.ok ? { ok: true, empty: r.text === "" && r.chars <= 0, text: r.text } : { ok: false, error: r.error }; },
    openChat: (title) => ax("open", title),
    clear: () => ax("clear"),
    ownEventAt: () => ownAt,
    // AXValue first (no HID event); only if WhatsApp refuses it, the clipboard (text saved and restored) and a Cmd+V.
    fill: (text) => {
      if (ax("fill", text).ok) return { ok: true, method: "ax" };
      const saved = sh("pbpaste").stdout || "";
      try { sh("pbcopy", [], text); ownAt = Date.now(); const r = ax("paste"); sleepSync(700); return { ok: !!r.ok, method: "clipboard" }; }
      finally { sh("pbcopy", [], saved); }
    },
    submit: () => { ownAt = Date.now(); return ax("submit"); },
    // A file: on the clipboard as a file (osascript, the path passed as an argument), Cmd+V, then the clipboard text is put back.
    fillFile: (file) => {
      const saved = sh("pbpaste").stdout || "";
      try {
        const c = sh("osascript", ["-e", "on run argv", "-e", "set the clipboard to (POSIX file (item 1 of argv))", "-e", "end run", file]);
        if (c.status !== 0) return { ok: false, error: "clipboard" };
        ownAt = Date.now(); const r = ax("paste"); sleepSync(700); return { ok: !!r.ok, method: "clipboard-file" };
      } finally { sh("pbcopy", [], saved); }
    },
    previewReady: () => { const r = ax("preview"); return r.ok ? !!r.ready : false; },
    cancel: () => { ownAt = Date.now(); return ax("cancel"); },
    ids: () => ax("ids").ids || [],
  };
}

// ── one send at a time ─────────────────────────────────────────────────────────────────────────
const lockFile = () => path.join(stateDir(), "send.lock");
function takeLock() {
  fs.mkdirSync(stateDir(), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try { const fd = fs.openSync(lockFile(), "wx"); fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() })); fs.closeSync(fd); return true; }
    catch {
      const held = readJson(lockFile(), null), since = held?.at ? new Date(held.at).getTime() : (() => { try { return fs.statSync(lockFile()).mtimeMs; } catch { return 0; } })();
      if (Date.now() - since < LOCK_STALE_MS) return false;
      fs.rmSync(lockFile(), { force: true }); // stale: the sender that took it is long gone
    }
  }
  return false;
}
const dropLock = () => { if (readJson(lockFile(), {}).pid === process.pid) fs.rmSync(lockFile(), { force: true }); };

// ── the send ───────────────────────────────────────────────────────────────────────────────────
// o: { cfg, text, check, auto, caseId, driver, db, minIdle, confirmMs, pollMs, sleep }. Returns the JSON object (never throws).
export async function runSend(o) {
  const { cfg, driver: d, db = realDb, check = false, auto = false } = o;
  const minIdle = o.minIdle ?? MIN_IDLE, confirmMs = o.confirmMs ?? 15000, pollMs = o.pollMs ?? 1000;
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const chat = cfg.replyChat, text = String(o.text ?? "").trim(), attach = o.attach ? String(o.attach) : null;
  const bad = (reason, detail = "", sent = false, extra = {}) => ({ ok: false, sent, reason, detail, chat, ...extra });
  const log = (r) => { // one line per attempt: case, reason, row. Never the text.
    if (check) return;
    try { fs.mkdirSync(stateDir(), { recursive: true }); fs.appendFileSync(path.join(stateDir(), "sends.jsonl"), JSON.stringify({ at: new Date().toISOString(), school: cfg.name, case: o.caseId || null, chat, ok: r.ok, sent: r.sent, reason: r.reason || null, row: r.row ?? null, auto, attach: !!attach }) + "\n"); } catch { /* the log is a record, not a gate */ }
  };
  const done = (r) => { log(r); return r; };
  let pressed = false;
  try {
    if (!chat) return done(bad("no-reply-chat", cfg.name + " has no replyChat"));
    if ((cfg.readOnlyChats || []).includes(chat)) return done(bad("read-only-chat", "replyChat is listed in readOnlyChats"));
    const tx = attach ? null : checkText(text);
    if (tx) return done(bad(tx[0], tx[1]));
    let att = null;
    if (attach) { att = checkAttach(cfg.name, attach, o.attachRoots ? { roots: o.attachRoots } : undefined); if (!att.ok) return done(bad(att.reason, att.detail)); }
    let titles;
    try { titles = db.titles(); } catch (e) { return done(bad("db-error", "cannot read the WhatsApp database: " + String(e.message).split("\n")[0].slice(0, 80))); }
    const mine = titles.find((t) => Number(t.pk) === Number(chat));
    const title = mine && norm(mine.name);
    if (!title) return done(bad("no-chat-title", "no title for chat " + chat + " in the database"));
    if (titles.filter((t) => norm(t.name) === title).length > 1) return done(bad("duplicate-title", "two chats share the title of chat " + chat));
    const checks = { text: true, title: true };
    if (!check && !takeLock()) return done(bad("lock-held", "another send is running"));
    try {
      if (d.locked()) return done(bad("locked", "the Mac is locked"));
      checks.unlocked = true;
      const idle = d.idle();
      if (idle < minIdle) return done(bad("user-active", "idle " + Math.floor(idle) + " s, need " + minIdle));
      checks.idle = true;
      if (!d.running()) return done(bad("not-running", "WhatsApp is not running"));
      checks.running = true;
      let t = d.openTitle();
      // a fresh window with no chat selected has no header and no composer: that is "another chat", not a failure
      const none = !t.ok && t.error === "no-header";
      if (!t.ok && !none) return done(bad(t.error === "no-access" ? "no-access" : "cannot-read-title", "the open chat's header cannot be read (" + (t.error || "?") + ")"));
      let c = none ? { ok: true, empty: true } : d.composer();
      if (!c.ok) return done(bad(c.error === "no-access" ? "no-access" : "cannot-read-composer", "the composer cannot be read (" + (c.error || "?") + ")"));
      checks.readable = true;
      let open = !none && norm(t.title) === title;
      if (!open && auto) return done(bad("wrong-chat-open", "another chat is open and --auto never switches"));
      if (open && !c.empty) return done(bad("composer-not-empty", "the composer already holds text"));
      checks.chatOpen = open; checks.composerEmpty = open ? true : null;
      if (check) return { ok: true, sent: false, check: true, chat, chatTitle: mine.name, willOpen: !open, checks };

      const t0 = Date.now();
      if (!open) {
        const r = d.openChat(title);
        if (!r || !r.ok) return done(bad("cannot-open-chat", "could not select the chat (" + (r?.error || "?") + (r?.matches != null ? ", " + r.matches + " matches" : "") + ")"));
        await sleep(o.openWaitMs ?? 800);
        t = d.openTitle();
        if (!t.ok) return done(bad("cannot-read-title", "the header cannot be read after selecting the chat"));
        if (norm(t.title) !== title) return done(bad("wrong-chat-open", "after selecting, another chat is open"));
        c = d.composer();
        if (!c.ok) return done(bad("cannot-read-composer", "the composer cannot be read after selecting the chat"));
        if (!c.empty) return done(bad("composer-not-empty", "the composer already holds text"));
      }

      const before = db.maxMine();
      const f = att ? d.fillFile(att.file) : d.fill(text);
      // Take back only our own text in our own chat: if a person switched chats or typed, the composer is theirs and stays as it is.
      // A file: Escape closes our own media preview, and only while the open chat is still ours.
      const undo = att
        ? () => { try { const tt = d.openTitle(); if (!tt.ok || norm(tt.title) === title) d.cancel?.(); } catch { /* best effort */ } }
        : () => { try { const tt = d.openTitle(), cc = d.composer(); if (tt.ok && norm(tt.title) === title && cc.ok && !cc.empty && norm(cc.text) === norm(text)) d.clear(); } catch { /* best effort */ } };
      if (!f || !f.ok) { undo(); return done(bad("fill-failed", att ? "the file did not go into WhatsApp" : "the text did not go into the composer")); }
      if (att) {
        let ready = false;
        for (let waited = 0; ; waited += pollMs) {
          if (d.previewReady?.() === true) { ready = true; break; }
          if (waited >= (o.previewMs ?? 8000)) break;
          await sleep(pollMs);
        }
        if (!ready) { undo(); return done(bad("fill-failed", "no media preview appeared")); }
      } else {
        const back = d.composer();
        if (!back.ok || norm(back.text) !== norm(text)) { undo(); return done(bad("composer-mismatch", "the composer does not hold exactly our text")); }
      }

      // The last look before the press: lock, idle, header, composer. A person at the keyboard (idle below the floor) or in another app wins.
      const own = d.ownEventAt?.() ?? null;
      const floor = own ? Math.max(0, (Date.now() - own) / 1000 - 3) : minIdle;
      if (d.locked()) { undo(); return done(bad("locked", "locked before the press")); }
      if (d.idle() < floor) { undo(); return done(bad("user-active", "someone used the Mac before the press")); }
      if (own && !/whatsapp/i.test(d.front?.() || "whatsapp")) { undo(); return done(bad("user-active", "another app came to the front")); }
      const t2 = d.openTitle();
      if (t2.ok ? norm(t2.title) !== title : !att) { undo(); return done(bad("title-changed", "the open chat changed before the press")); } // the preview may hide the header: tolerated for a file only
      if (!att) { const c2 = d.composer(); if (!c2.ok || norm(c2.text) !== norm(text)) { undo(); return done(bad("composer-mismatch", "the composer changed before the press")); } }

      // From here on, never undo and never press again: whatever happens next is "unknown" until a row proves it.
      let sub = null;
      pressed = true;
      try { sub = d.submit(); } catch { /* a thrown press may still have gone through: the database decides */ }
      const end = Date.now() + confirmMs;
      for (;;) {
        let rows;
        try { rows = db.mineAfter(before); } catch (e) { return done(bad("db-error", "cannot read the database to confirm", "unknown")); }
        const ours = rows.filter((r) => (att ? isMediaRow(r) : norm(r.text) === norm(text)));
        const right = ours.find((r) => Number(r.chat) === Number(chat));
        if (right) return done({ ok: true, sent: true, row: Number(right.pk), chat, at: new Date().toISOString(), ...(o.verbose ? { ms: Date.now() - t0 } : {}) });
        if (ours.length) { const r = bad("wrong-chat", "our text appeared as row " + ours[0].pk + " in chat " + ours[0].chat + ", not chat " + chat, "unknown", { row: Number(ours[0].pk) }); console.error("LOUD: send.mjs wrote to the WRONG chat: " + r.detail); return done(r); }
        if (Date.now() >= end) return done(bad(sub && sub.ok === false ? "submit-failed" : "row-not-confirmed", "no matching row appeared; check the group by hand, do not resend", "unknown"));
        await sleep(pollMs);
      }
    } finally { if (!check) dropLock(); }
  } catch (e) {
    return done(bad("db-error", "unexpected: " + String(e.message || e).split("\n")[0].slice(0, 100), pressed ? "unknown" : false));
  }
}

// ── CLI ────────────────────────────────────────────────────────────────────────────────────────
async function main() {
  const argv = process.argv.slice(2);
  const val = (k) => { const i = argv.indexOf("--" + k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null; };
  const out = (o) => { console.log(JSON.stringify(o)); process.exitCode = o.ok ? 0 : 1; };
  let cfg;
  try { cfg = school(argv[0] && !argv[0].startsWith("--") ? argv[0] : undefined); } catch (e) { return out({ ok: false, sent: false, reason: "no-school", detail: String(e.message).slice(0, 100) }); }
  const f = val("file"), attach = val("attach");
  let text = "";
  if (!attach) { try { text = fs.readFileSync(f, "utf8"); } catch { return out({ ok: false, sent: false, reason: "no-text-file", detail: "pass --file <txt> or --attach <file>", chat: cfg.replyChat }); } }
  out(await runSend({ cfg, text, attach, check: argv.includes("--check"), auto: argv.includes("--auto"), caseId: val("case"), driver: realDriver() }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) await main();
