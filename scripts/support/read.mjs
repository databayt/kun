// read.mjs — turn a case's media (voice, video, screenshots) into text on this Mac. No cloud, $0 beyond the Max plan.
//   loop.mjs read [--school s] [--case id] [--dry-run]       ingest runs it after inbox (--no-read skips)
// inbox.mjs saved each case's attachments (kind, key, mime, size; never a url) to
//   ~/.cache/support/<school>/media/<caseId>/attachments.json. Presigned urls expire in 15 min, so this step re-fetches
// fresh ones, downloads, then: audio/video -> ffmpeg 16 kHz wav -> mlx_whisper; images + video keyframes -> haiku lane.
// Output: ~/.cache/support/<school>/readings/<caseId>.md (private; sections Voice / Video / Images), case.readAt set.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { STATE_DIR, HOME, readJson, writeJson, scrubBatch, runLane, UNTRUSTED_ARGS, LANE_SANDBOX, school as schoolCfg, supportFlag, isLive, cacheRoot as defaultCacheRoot } from "./lib.mjs";
import { inboxBase, inboxToken } from "./inbox.mjs";

export const MAX_BYTES = 100 * 1024 * 1024;
export const MAX_TRIES = 3; // a case that fails this many runs stops spending the pool until `read --case <id>`
const MAX_PAGES = 10;
const WHISPER_MODEL = "mlx-community/whisper-large-v3-turbo";
const IMG_PROMPT = (files) => "Read these screenshots from a school-software user:\n" + files.map((f) => "- " + f).join("\n") +
  "\nIn English, say what screen/page is shown, any error text verbatim (keep Arabic as-is), and what the user seems to be trying to do. No names, phone numbers or faces described.";
const EXT = { "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/webm": "webm", "audio/wav": "wav", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/gif": "gif" };
const extOf = (a) => EXT[String(a.mime || "").split(";")[0].toLowerCase()] || path.extname(String(a.key || "")).slice(1) || "bin";

const defaultExec = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 20 * 60000, maxBuffer: 1 << 24, stdio: ["ignore", "pipe", "pipe"] });
  return { status: r.error ? (r.error.code === "ENOENT" ? 127 : 1) : r.status, stderr: (r.stderr || "").trim().slice(0, 300), missing: r.error?.code === "ENOENT" };
};

// Audio file -> transcript text, or throws. exec(cmd, args) -> { status, stderr }.
export function transcribe(exec, input, dir, lang = "ar") {
  const base = path.basename(input).replace(/\.[^.]+$/, ""), wav = path.join(dir, base + ".wav");
  let r = exec("ffmpeg", ["-loglevel", "error", "-y", "-i", input, "-ar", "16000", "-ac", "1", wav]);
  if (r.status !== 0) throw Object.assign(new Error("ffmpeg failed: " + (r.stderr || r.status)), { missing: r.missing && "ffmpeg" });
  r = exec("mlx_whisper", [wav, "--language", lang, "--model", WHISPER_MODEL, "--output-format", "txt", "--output-dir", dir]);
  if (r.status !== 0) throw Object.assign(new Error("mlx_whisper failed: " + (r.stderr || r.status)), { missing: r.missing && "mlx_whisper" });
  const txt = path.join(dir, base + ".txt");
  const text = fs.existsSync(txt) ? fs.readFileSync(txt, "utf8").replace(/\s+/g, " ").trim() : "";
  if (!text) throw new Error("empty transcript");
  return text;
}

// opts: { fetch, exec, lane, scrub, stateDir, cacheRoot, now, dryRun, school, caseId, base, token, log }
export async function runRead(opts = {}) {
  const f = opts.fetch || globalThis.fetch, exec = opts.exec || defaultExec, lane = opts.lane || runLane, scrub = opts.scrub || scrubBatch, log = opts.log || (() => {});
  const dir = opts.stateDir || STATE_DIR, CASES = path.join(dir, "cases.json");
  const cacheRoot = opts.cacheRoot || defaultCacheRoot();
  const now = opts.now || (() => new Date()), dry = !!opts.dryRun;
  // The haiku image lane spends the Max pool: it runs when jobs.$support.intake (or live) is on. whisper and ffmpeg are always on.
  const flags = { intake: supportFlag("intake"), live: isLive(), ...(opts.flags || {}) };
  const haikuOn = flags.intake || flags.live;
  const store = readJson(CASES, { updated: null, cases: [] });
  const todo = store.cases.filter((c) => c.media && c.inboxId && (!opts.school || c.school === opts.school) &&
    (opts.caseId ? c.id === opts.caseId : !c.readAt));
  const out = { candidates: todo.length, read: 0, skipped: 0, failed: 0, dryRun: dry || undefined, cases: [] };
  if (dry) { for (const c of todo) { log("read (dry-run): would read " + c.id + " " + JSON.stringify(c.media)); out.cases.push(c.id); } return out; }
  if (!todo.length) return out;

  const base = opts.base || inboxBase(), token = opts.token ?? inboxToken();
  if (!token) throw new Error("no inbox token: set SUPPORT_INBOX_TOKEN or store Keychain item support-inbox-token");
  const headers = { Authorization: "Bearer " + token };
  const warned = new Set(), missing = new Set();
  const gateWarned = { v: false };
  const gated = () => { if (!gateWarned.v) { gateWarned.v = true; log("read: jobs.$support.intake and live are off - screenshots and video frames wait (readAt stays null)"); } };
  const warn = (tool) => { if (!warned.has(tool)) { warned.add(tool); log("read: " + tool + " not found on this Mac - skipping what needs it"); } missing.add(tool); };

  for (const c of todo) {
    const mdir = path.join(cacheRoot, c.school, "media", c.id);
    const saved = readJson(path.join(mdir, "attachments.json"), null);
    if (!opts.caseId && (c.readTries || 0) >= MAX_TRIES) { out.skipped++; continue; } // gave up; --case retries by hand
    if (!saved?.attachments?.length) { out.skipped++; log("read: " + c.id + " has no saved attachments"); continue; }
    // fresh presigned urls: the inbox item again, by its createdAt
    const since = new Date(new Date(saved.createdAt || c.openedAt).getTime() - 1).toISOString();
    let fresh = [];
    try {
      // page by cursor until the item shows up (a busy day can push it past the first page)
      let cur = since;
      for (let page = 0; page < MAX_PAGES; page++) {
        const res = await f(base + "/api/support/inbox?" + new URLSearchParams({ since: cur, limit: "200" }), { headers });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const j = await res.json();
        const hit = (j.items || []).find((i) => i.id === c.inboxId);
        if (hit) { fresh = hit.attachments || []; break; }
        if (!j.items?.length || !j.cursor || j.cursor === cur) break;
        cur = j.cursor;
      }
    } catch (e) { out.failed++; log("read: " + c.id + " cannot fetch fresh urls (" + e.message + ")"); continue; }
    const urlOf = new Map(fresh.map((a) => [a.key, a.url]));
    const lang = saved.lang === "en" ? "en" : "ar";
    const sec = { Voice: [], Video: [], Images: [] };
    let wanted = 0, done = 0, gatedHere = false;
    fs.mkdirSync(mdir, { recursive: true, mode: 0o700 });

    for (const [n, a] of saved.attachments.entries()) {
      if (a.kind === "file") continue;
      wanted++;
      const label = "#" + (n + 1) + " (" + a.kind + ")";
      if (a.kind === "image" && !haikuOn) { gated(); gatedHere = true; continue; }
      const url = urlOf.get(a.key);
      if (!url) { log("read: " + c.id + " " + label + " has no url (expired or unavailable)"); continue; }
      if (a.size > MAX_BYTES) { log("read: " + c.id + " " + label + " over 100 MB, skipped"); continue; }
      const file = path.join(mdir, (n + 1) + "." + extOf(a));
      const partFile = path.join(mdir, (n + 1) + ".read.json");
      const part = readJson(partFile, null);
      if (part?.sections) { for (const [k, v] of Object.entries(part.sections)) sec[k].push(...v); done++; continue; }
      const mine = { Voice: [], Video: [], Images: [] };
      const push = (k, v) => { sec[k].push(v); mine[k].push(v); };
      try {
        if (!fs.existsSync(file)) {
          const r = await f(url);
          if (!r.ok) throw new Error("download HTTP " + r.status);
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length > MAX_BYTES) throw new Error("over 100 MB");
          if (a.size && buf.length !== a.size) throw new Error("size mismatch " + buf.length + " vs " + a.size);
          fs.writeFileSync(file, buf, { mode: 0o600 });
        }
        if (a.kind === "audio" || a.kind === "video") {
          const tool = (e) => { if (e.missing) warn(e.missing); };
          if (a.kind === "audio" || !missing.has("ffmpeg")) {
            try {
              const text = transcribe(exec, file, mdir, lang);
              push(a.kind === "audio" ? "Voice" : "Video", "### " + label + "\n\nTranscript: " + text);
            } catch (e) { tool(e); if (a.kind === "audio" || e.missing) throw e; } // a silent video still has frames
          }
        }
        let frames = [];
        if (a.kind === "video") {
          const pat = path.join(mdir, (n + 1) + "-frame-%02d.jpg");
          const r = exec("ffmpeg", ["-loglevel", "error", "-y", "-i", file, "-vf", "fps=1/5", "-frames:v", "6", pat]);
          if (r.status !== 0) { if (r.missing) warn("ffmpeg"); throw new Error("keyframes failed: " + r.stderr); }
          frames = fs.readdirSync(mdir).filter((x) => x.startsWith((n + 1) + "-frame-") && x.endsWith(".jpg")).sort().map((x) => path.join(mdir, x));
        }
        const pics = a.kind === "image" ? [file] : frames;
        if (pics.length && !haikuOn) { gated(); throw Object.assign(new Error("gated"), { gated: true }); }
        if (pics.length) {
          const r = lane("haiku", IMG_PROMPT(pics), { stage: "read", maxTurns: 4, args: UNTRUSTED_ARGS, cwd: LANE_SANDBOX });
          if (!r.ok) throw new Error("describe failed: " + r.error);
          push(a.kind === "image" ? "Images" : "Video", "### " + label + (a.kind === "video" ? " - frames" : "") + "\n\n" + r.text);
        }
        fs.writeFileSync(partFile, JSON.stringify({ sections: mine }), { mode: 0o600 });
        done++;
      } catch (e) { if (e.gated) gatedHere = true; else log("read: " + c.id + " " + label + ": " + e.message); }
    }

    const body = Object.entries(sec).filter(([, v]) => v.length).map(([k, v]) => "## " + k + "\n\n" + v.join("\n\n")).join("\n\n");
    if (body) {
      const rdir = path.join(cacheRoot, c.school, "readings");
      fs.mkdirSync(rdir, { recursive: true, mode: 0o700 });
      const file = path.join(rdir, c.id + ".md");
      fs.writeFileSync(file, "# Reading " + c.id + "\n\n" + body + "\n", { mode: 0o600 });
      let sc;
      try { sc = scrub(schoolCfgId(c.school), [body]); } catch { sc = { ok: false }; }
      c.readBlocked = !(sc.ok && sc.results?.[0]?.ok);
    }
    if (wanted > 0 && done === wanted) { c.readAt = now().toISOString(); c.updatedAt = c.readAt; out.read++; out.cases.push(c.id); }
    else if (gatedHere) out.skipped++;
    else { out.failed++; c.readTries = (c.readTries || 0) + 1; if (c.readTries >= MAX_TRIES) log("read: " + c.id + " gave up after " + MAX_TRIES + " tries"); }
  }
  store.updated = now().toISOString();
  writeJson(CASES, store);
  log("read: " + out.read + " read, " + out.failed + " incomplete, " + out.skipped + " skipped");
  return out;
}
function schoolCfgId(name) { try { return schoolCfg(name).schoolId || ""; } catch { return ""; } }
