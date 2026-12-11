#!/usr/bin/env node
// Mac sender of the TikTok Studio lane (kun#362, epic #357): posts a brand's scheduled TikTok variants through
// TikTok Studio's web upload, because the Content Posting API stays SELF_ONLY until an audit passes.
//
//   node scripts/social-tiktok-studio.mjs --brand balqalam [--dry] [--once]
//
//   --brand   which brand's Chrome and queue (balqalam → :9224, its own profile; never mkan's :9223 nor the vault)
//   --dry     reads the queue and prints what it WOULD send; claims nothing, downloads nothing, opens no browser
//   --once    one pass, then exit (what launchd runs, every 15 min); without it the pass repeats every 15 min
//
// Per due variant: claim (scheduled → publishing, atomic on the server) → download the mp4 → mkan's Studio uploader
// (`pnpm --dir ~/mkan tt:upload --foreign=<handle> …`, TIKTOK_CDP = the brand's Chrome) → report the outcome.
//   - A video is posted only when the media set is exactly one video. Images and carousels are skipped with a logged
//     reason (TikTok photo mode through Studio is out of scope), and stay scheduled.
//   - An upload that may have posted (Post clicked, no confirmation, or the uploader died / timed out with no answer)
//     is reported `unknown`: the server fails the row with an `unknown:` note and NEVER offers it again. A person looks
//     at the account first. Nothing re-sends on its own.
//   - A failure before Post is clicked goes back to the queue with the drain's backoff, up to 3 attempts.
//   - Signed out / Chrome down: nothing is claimed. Exit 77 (needs a person: `node scripts/tiktok-chrome-login.mjs`).
//
// API: https://kun.databayt.org/api/machine/social/studio (GET due, POST claim | report), Bearer KUN_MACHINE_TOKEN
// (env, else the keychain: service org.databayt.kun.machine, account <login>/KUN_MACHINE_TOKEN; login = KUN_LOGIN || abdout).
// Exit codes: 0 all done (or nothing due) · 1 a variant failed · 2 the API could not be used · 77 signed out · 79 Chrome down.
// Log: one JSON line per variant in ~/.claude/logs/social-tiktok-studio.log (never the token).
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { brandChrome, cdpUp, cdpUrl, sleep, tiktokSignedIn } from "./lib/tiktok-cdp.mjs";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--")) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`--${n}=`));
  return eq ? eq.slice(n.length + 3) : d;
};

const DRY = flag("dry");
const ONCE = flag("once");
const brand = opt("brand", "balqalam");
const login = process.env.KUN_LOGIN || "abdout";
const API = (process.env.KUN_API || "https://kun.databayt.org").replace(/\/+$/, "");
const HOME = homedir();
const MKAN = process.env.MKAN_DIR || join(HOME, "mkan");
const CACHE = join(HOME, ".cache", "social-tiktok-studio", brand);
const LOG = join(HOME, ".claude", "logs", "social-tiktok-studio.log");
const LOCK = join(HOME, ".claude", "state", `social-tiktok-studio.${brand}.lock`);
const LOOP_MS = 15 * 60_000;
// Studio takes up to 15 min to take a big file and 3 more to confirm Post.
const UPLOAD_TIMEOUT_MS = 25 * 60_000;
const MAX_PER_RUN = Number(process.env.STUDIO_MAX_PER_RUN || 3);

let chrome;
try {
  chrome = brandChrome(brand);
} catch (e) {
  console.error(`✗ ${e.message}`);
  process.exit(2);
}
const CDP = cdpUrl(chrome.port);

const say = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);

function logLine(rec) {
  try {
    mkdirSync(join(HOME, ".claude", "logs"), { recursive: true });
    appendFileSync(LOG, `${JSON.stringify({ at: new Date().toISOString(), brand, dry: DRY, ...rec })}\n`);
  } catch {
    /* the console line stands */
  }
}

function token() {
  const env = (process.env.KUN_MACHINE_TOKEN || "").trim();
  if (env) return env;
  try {
    return execFileSync("/usr/bin/security", ["find-generic-password", "-s", "org.databayt.kun.machine", "-a", `${login}/KUN_MACHINE_TOKEN`, "-w"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** One API call → parsed JSON, or an ApiError carrying the HTTP status (409 = conflict, 404 = route not deployed). */
async function api(method, path, body) {
  const key = token();
  if (!key) throw new ApiError(`no machine token: set KUN_MACHINE_TOKEN or store it in the keychain (org.databayt.kun.machine, ${login}/KUN_MACHINE_TOKEN)`, 0);
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new ApiError(`${API} is unreachable (${e.message})`, 0);
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON: a 404 page */
  }
  if (res.status === 404 && !data) {
    throw new ApiError(`${path.split("?")[0]} answered 404 — the studio route is not deployed to ${API} yet`, 404);
  }
  if (!res.ok) throw new ApiError(data?.error ? String(data.error) : `HTTP ${res.status}`, res.status);
  return data;
}

/** The report must land: the video may already be public. Retried; a last failure is loud. */
async function report(payload) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      return await api("POST", "/api/machine/social/studio", { action: "report", ...payload });
    } catch (e) {
      last = e;
      if (e.status === 409) throw e; // the row is no longer ours (reaped, or already reported)
      await sleep(2_000 * (i + 1));
    }
  }
  throw last;
}

async function download(url, to) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!res.ok || !res.body) throw new Error(`download ${url} → HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(to));
  if (statSync(to).size < 1024) throw new Error(`download ${url} gave ${statSync(to).size} bytes`);
}

/** Run mkan's Studio uploader for one file; resolves with its TT_RESULT (or null when it gave none) and exit state. */
function upload(mp4, captionPath, aigc) {
  return new Promise((resolve) => {
    const args = ["--dir", MKAN, "tt:upload", `--foreign=${chrome.handle}`, `--file=${mp4}`, `--caption=${captionPath}`, ...(aigc ? ["--aigc"] : [])];
    const child = spawn("pnpm", args, {
      env: { ...process.env, TIKTOK_CDP: CDP, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}` },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, UPLOAD_TIMEOUT_MS);
    child.stdout.on("data", (d) => {
      out += d;
      process.stdout.write(d);
    });
    child.stderr.on("data", (d) => process.stderr.write(d));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ result: null, code: -1, timedOut, spawnError: e.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const line = out.split("\n").reverse().find((l) => l.startsWith("TT_RESULT "));
      let result = null;
      try {
        result = line ? JSON.parse(line.slice("TT_RESULT ".length)) : null;
      } catch {
        /* treated as no answer */
      }
      resolve({ result, code, timedOut });
    });
  });
}

/** The brand's Chrome, up and signed in — or a verdict, before anything is claimed. */
async function preflight() {
  if (!(await cdpUp(chrome.port))) {
    try {
      execFileSync("launchctl", ["kickstart", `gui/${process.getuid()}/${chrome.label}`], { stdio: "ignore", timeout: 15_000 });
    } catch {
      /* the agent is not installed */
    }
    for (let i = 0; i < 20 && !(await cdpUp(chrome.port)); i++) await sleep(2_000);
  }
  if (!(await cdpUp(chrome.port))) {
    return { ok: false, code: 79, why: `no Chrome on :${chrome.port} — install ${chrome.label} (see scripts/launchd) and sign in once: node scripts/tiktok-chrome-login.mjs --brand ${brand}` };
  }
  if (!(await tiktokSignedIn(chrome.port).catch(() => false))) {
    return { ok: false, code: 77, why: `the ${brand} Chrome (:${chrome.port}) is signed out of TikTok — run: node scripts/tiktok-chrome-login.mjs --brand ${brand}` };
  }
  return { ok: true };
}

function lock() {
  mkdirSync(join(HOME, ".claude", "state"), { recursive: true });
  if (existsSync(LOCK)) {
    const pid = Number(readFileSync(LOCK, "utf8").trim());
    let alive = false;
    try {
      process.kill(pid, 0);
      alive = pid > 0 && pid !== process.pid;
    } catch {
      /* stale lock */
    }
    if (alive) return false;
  }
  writeFileSync(LOCK, String(process.pid));
  return true;
}

const shortText = (t) => t.replace(/\s+/g, " ").trim().slice(0, 70);

/** One pass over the queue. Returns the exit code. */
async function pass() {
  let due;
  try {
    due = await api("GET", `/api/machine/social/studio?brand=${encodeURIComponent(brand)}&channel=tiktok`);
  } catch (e) {
    say(`✗ could not read the queue: ${e.message}`);
    logLine({ event: "queue-error", error: e.message });
    // Before deploy the route does not exist: a dry run says so and is fine, a live run is a real failure.
    return DRY && e.status === 404 ? 0 : 2;
  }
  const held = due.held ?? [];
  for (const h of held) say(`! ${h.id} is held, not offered: ${String(h.result).slice(0, 120)} — look at the TikTok account, then fix the row by hand`);
  const variants = due.variants ?? [];
  if (!variants.length) {
    say(`nothing due for ${brand}/tiktok${held.length ? ` (${held.length} held)` : ""}`);
    return 0;
  }

  const postable = [];
  for (const v of variants) {
    if (v.video) postable.push(v);
    else {
      const why = `skipped: ${v.mediaUrls.length} media item(s), not exactly one video — TikTok photo/carousel posting through Studio is not supported yet`;
      say(`- ${v.id}: ${why}`);
      logLine({ event: "skip", id: v.id, reason: why });
    }
  }
  if (!postable.length) return 0;

  if (DRY) {
    say(`dry run — ${postable.length} video(s) would go to the ${brand} TikTok (${CDP}, as @${chrome.handle}); nothing claimed, downloaded or opened`);
    for (const v of postable) {
      say(`  would send ${v.id}  due ${v.scheduledFor}  attempt ${v.attempts + 1}${v.aiGenerated ? "  AI label ON" : ""}`);
      say(`    video   ${v.mediaUrls[0]}`);
      say(`    caption ${shortText(v.text)}${v.text.length > 70 ? "…" : ""} (${v.text.length} chars)`);
      logLine({ event: "would-send", id: v.id, video: v.mediaUrls[0], captionChars: v.text.length });
    }
    return 0;
  }

  const pre = await preflight();
  if (!pre.ok) {
    say(`✗ ${pre.why}`);
    logLine({ event: "preflight", code: pre.code, error: pre.why });
    return pre.code;
  }

  let failed = 0;
  let sent = 0;
  for (const v of postable) {
    if (sent >= MAX_PER_RUN) {
      say(`${MAX_PER_RUN} per run reached; the rest wait for the next pass`);
      break;
    }
    // A person does not post three videos in the same minute.
    if (sent > 0) await sleep(120_000 + Math.random() * 90_000);
    const started = Date.now();

    let claimed;
    try {
      claimed = (await api("POST", "/api/machine/social/studio", { action: "claim", id: v.id })).variant;
    } catch (e) {
      say(`- ${v.id}: not claimed (${e.message})`);
      logLine({ event: "claim-failed", id: v.id, status: e.status, error: e.message });
      if (e.status !== 409) failed += 1;
      continue;
    }
    sent += 1;
    const dir = join(CACHE, claimed.id);
    mkdirSync(dir, { recursive: true });
    const mp4 = join(dir, "video.mp4");
    const captionPath = join(dir, "caption.txt");
    let outcome;
    try {
      writeFileSync(captionPath, claimed.text);
      rmSync(mp4, { force: true });
      await download(claimed.mediaUrls[0], mp4);
    } catch (e) {
      // Nothing reached TikTok: safe to put back for another attempt.
      outcome = { ok: false, error: `download failed: ${e.message}` };
    }

    if (!outcome) {
      say(`▶ ${claimed.id}: uploading (${(statSync(mp4).size / 1048576).toFixed(1)} MB) as @${chrome.handle}`);
      const r = await upload(mp4, captionPath, claimed.aiGenerated);
      const res = r.result;
      if (res?.ok) {
        outcome = { ok: true, url: res.url, externalId: res.id, note: res.url ? undefined : res.shot ? `no post URL shown; Studio screenshot ${res.shot}` : undefined };
      } else if (res && res.unknown === false) {
        outcome = { ok: false, error: res.error || "upload failed before Post" };
      } else {
        // Post was clicked (unknown:true), or the uploader gave no answer at all: it may be live. Never re-sent.
        const why = res?.error || (r.timedOut ? "the uploader timed out" : r.spawnError ? `the uploader would not start (${r.spawnError})` : `the uploader exited ${r.code} without a result`);
        outcome = { ok: false, unknown: true, error: why };
      }
    }

    try {
      const rep = await report({ id: claimed.id, ...outcome });
      say(`${outcome.ok ? "✅" : outcome.unknown ? "⚠️" : "✗"} ${claimed.id}: ${outcome.ok ? `posted${outcome.url ? ` — ${outcome.url}` : ""}` : outcome.error} → ${rep.status}`);
    } catch (e) {
      say(`✗ ${claimed.id}: could not report (${e.message})${outcome.ok ? " — THE VIDEO IS POSTED; mark the row published by hand" : ""}`);
      logLine({ event: "report-failed", id: claimed.id, outcome, error: e.message });
      failed += 1;
      continue;
    }
    logLine({ event: outcome.ok ? "posted" : outcome.unknown ? "unknown" : "failed", id: claimed.id, ms: Date.now() - started, url: outcome.url, externalId: outcome.externalId, error: outcome.error, note: outcome.note });
    if (outcome.ok) rmSync(mp4, { force: true });
    else failed += 1;
  }
  return failed ? 1 : 0;
}

async function main() {
  if (!DRY && !lock()) {
    say(`another ${brand} sender is running — leaving it be`);
    return 0;
  }
  try {
    if (ONCE) return await pass();
    for (;;) {
      const code = await pass();
      if (code === 77 || code === 79) say(`(exit ${code}; trying again in 15 min)`);
      await sleep(LOOP_MS);
    }
  } finally {
    if (!DRY) rmSync(LOCK, { force: true });
  }
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`✗ ${e?.stack || e}`);
    process.exit(1);
  },
);
