#!/usr/bin/env node
// mkan — Mkan's pipelines for the Kun app: home photos made from videos, the TikTok page, every scheduled Mkan job.
// No AI and no shell: it reads the mkan checkout's own files, runs `pnpm tt:photos` there, and leaves jobs to jobs.mjs.
//
//   node .claude/scripts/mkan.mjs list [--json]      { photos, posts, jobs }; a part that fails is { error }
//   node .claude/scripts/mkan.mjs act make K7510 | batch | undo K7510 | post | log [--json] [--dry-run]
//   node .claude/scripts/mkan.mjs act run|pause|resume <mkan job key> [--json] [--dry-run]
//
// MKAN_DIR (~/mkan) · MKAN_STATE_DIR (~/.claude/state/mkan). Nothing printed carries a phone number, a handle or a
// broker's name: posts are copied field by field, and a failure is told in one of a few plain sentences.
import { execFile, spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const JOBS = path.join(HERE, "jobs.mjs")
const POST_JOB = "hermes:mkan-tiktok-post"
const PART_MS = 18_000
const BATCH = 60 // about 20 minutes
const DEFAULT_CAP = 5 // tiktok-post-pure.ts CADENCE.defaultCap
const REF = /^K\d{1,7}$/
const PATH = [path.dirname(process.execPath), path.join(os.homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", process.env.PATH].filter(Boolean).join(path.delimiter)

export function makeCtx(env = process.env) {
  return {
    mkan: env.MKAN_DIR || path.join(os.homedir(), "mkan"),
    state: env.MKAN_STATE_DIR || path.join(os.homedir(), ".claude", "state", "mkan"),
    cap: Number(env.TIKTOK_POSTS_MAX) || null,
    now: () => new Date(),
    exec,
    detach,
  }
}

function exec(cmd, argv, { cwd, timeout = PART_MS } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, argv, { cwd, timeout, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PATH } }, (e, out, err) =>
      resolve({ ok: !e, out: String(out), err: e?.killed ? "timed out" : String(err || e?.message || "") }),
    )
  })
}

function detach(cmd, argv, { cwd, log }) {
  fs.mkdirSync(path.dirname(log), { recursive: true })
  const fd = fs.openSync(log, "a")
  fs.writeSync(fd, `\n=== ${new Date().toISOString()} ${[cmd, ...argv].join(" ")}\n`)
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, argv, { cwd, detached: true, stdio: ["ignore", fd, fd], env: { ...process.env, PATH } })
    child.once("error", (e) => (fs.closeSync(fd), reject(e)))
    child.once("spawn", () => (fs.closeSync(fd), child.unref(), resolve()))
  })
}

// ── privacy ────────────────────────────────────────────────────────────────────
/** Free text with links, handles and phone numbers taken out (a date stays). */
export function scrub(text, max = 200) {
  if (typeof text !== "string") return null
  const clean = text
    .replace(/\bhttps?:\/\/\S+/g, "…")
    .replace(/@[\p{L}\p{N}_.]+/gu, "…")
    .replace(/\+?\d(?:[\s().-]?\d){6,}/g, (m) => (/^\d{4}-\d{2}-\d{2}$/.test(m) ? m : "…"))
    .trim()
  return clean ? clean.slice(0, max) : null
}

const REASONS = [
  [/without blur/, "too much text on the video"],
  [/not clean enough|text still on|frames for the broker/, "the text could not be cleaned"],
  [/GiB free|ENOSPC/i, "not enough disk space"],
  [/no network|ENOTFOUND|ETIMEDOUT/i, "no network"],
  [/could not be fetched/, "the source video is gone"],
  [/shorter than/, "the video is too short or unreadable"],
  [/landscape video/, "a landscape video"],
  [/home is taken/, "the home is taken"],
  [/no YES on file/, "no permission yet"],
  [/video step failed|ffmpeg|measure:/, "the video step failed"],
]
/** A render's refusal as one plain sentence. Its own words are never passed on: they can quote what is on a video. */
export const plainReason = (why) => REASONS.find(([re]) => re.test(why))?.[1] ?? "it failed (see the job's log)"

// ── photos ─────────────────────────────────────────────────────────────────────
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {})
const arr = (v) => (Array.isArray(v) ? v : [])
const str = (v) => (typeof v === "string" && v ? v : null)
const num = (v) => (Number.isFinite(v) ? v : null)
const jsonIn = (out) => JSON.parse(out.slice(out.indexOf("{")))

export function shapePhotos(raw) {
  const r = obj(raw)
  if (num(r.homes) === null) throw new Error("the photo engine printed no status")
  return {
    homes: r.homes,
    live: num(r.live) ?? 0,
    public: num(r.public) ?? 0,
    waiting: num(r.waiting) ?? 0,
    running: r.running === true,
    outcomes: Object.fromEntries(Object.entries(obj(r.outcomes)).filter(([, n]) => num(n) !== null)),
    last: arr(r.last).map(obj).filter((l) => REF.test(l.ref)).map((l) => ({
      ref: l.ref,
      status: str(l.status) ?? "unknown",
      photos: num(l.photos),
      why: str(l.why)?.startsWith("Command failed") ? "the photo step failed" : scrub(l.why),
      title: scrub(l.title),
      at: str(l.at),
      page: str(l.page)?.startsWith("https://www.mkan.") ? l.page : null,
      urls: arr(l.urls).filter((u) => typeof u === "string" && u.startsWith("https://cdn.databayt.org/")),
      board: str(l.board),
    })),
    claude: { spent: num(obj(r.claude).spent), cap: num(obj(r.claude).cap) },
  }
}

async function photos(ctx) {
  const r = await ctx.exec("pnpm", ["-s", "tt:photos", "--status", "--json", "--last=40"], { cwd: ctx.mkan })
  if (!r.ok) throw new Error(scrub(r.err.trim().split("\n").pop()) ?? "the photo engine did not answer")
  return shapePhotos(jsonIn(r.out))
}

// ── TikTok ─────────────────────────────────────────────────────────────────────
const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"))
  } catch (e) {
    if (e.code === "ENOENT") return fallback
    throw new Error(`${path.basename(file)} cannot be read`)
  }
}
const videoUrl = (u) => (typeof u === "string" && /^https:\/\/www\.tiktok\.com\/@[\w.-]+\/video\/\d+$/.test(u) ? u : null)

/** Today's queue and posts, copied field by field. The day folder is named by the UTC date, as tiktok-post.ts does. */
export function posts(ctx) {
  const root = path.join(ctx.mkan, "scripts", "crm", ".data")
  const data = path.join(root, "tiktok-post")
  if (!fs.existsSync(data)) throw new Error("no TikTok data in the mkan folder")
  const day = ctx.now().toISOString().slice(0, 10)
  const dir = path.join(data, day)
  const files = fs.existsSync(dir) ? fs.readdirSync(dir) : []
  const has = new Set(files)
  const ledger = obj(readJson(path.join(data, "posted.json"), {}))
  const uploads = obj(readJson(path.join(dir, "uploads.json"), {}))
  const pending = obj(readJson(path.join(dir, "pending.json"), {}))
  const out = new Set(Object.keys(uploads).filter((k) => REF.test(k)))
  for (const [ref, e] of Object.entries(ledger)) if (REF.test(ref) && str(obj(e).postedAt)?.startsWith(day)) out.add(ref)
  const posted = [...out].map((ref) => {
    const e = obj(ledger[ref])
    return { ref, at: str(uploads[ref]) ?? str(e.postedAt), url: videoUrl(e.url), views: num(e.views) }
  })
  posted.sort((a, b) => String(a.at).localeCompare(String(b.at)))

  const why = (name) => plainReason(fs.readFileSync(path.join(dir, name), "utf8"))
  const queue = []
  for (const r of arr(readJson(path.join(dir, "queue.json"), []))) {
    const ref = str(obj(r).code)?.trim() || `K${obj(r).id}`
    if (!REF.test(ref) || out.has(ref)) continue
    const state = pending[ref] ? "pending" : has.has(`${ref}.rejected`) ? "refused" : has.has(`${ref}.mp4`) && has.has(`${ref}.txt`) ? "ready" : "waiting"
    queue.push({ ref, state, why: state === "refused" ? why(`${ref}.rejected`) : null })
  }
  const failed = files
    .filter((f) => /^K\d{1,7}\.(rejected|error)$/.test(f))
    .sort((a, b) => fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs)[0]
  const cap = ctx.cap ?? num(obj(readJson(path.join(root, "tiktok", "cadence.json"), {})).cap) ?? DEFAULT_CAP
  return { day, perDay: cap, posted, queue, failure: failed ? { ref: failed.split(".")[0], why: why(failed) } : null }
}

// ── jobs ───────────────────────────────────────────────────────────────────────
export const isMkanJob = (r) => /(^|\/)mkan$/.test(r?.repo ?? "") || /mkan/.test(r?.key ?? "")

export function shapeJobs(rows) {
  return arr(rows).filter(isMkanJob).map((r) => ({
    key: r.key,
    schedule: str(r.schedule),
    next: str(r.next),
    state: str(r.state) ?? "unknown",
    why: scrub(r.why),
    needs_human: r.needs_human === true,
    last_ok: str(r.last_ok),
    paused: r.paused === true,
    actions: arr(r.actions).filter((a) => ["run", "pause", "resume", "log"].includes(a)),
  }))
}

async function jobs(ctx) {
  const r = await ctx.exec(process.execPath, [JOBS, "list", "--json"])
  if (!r.ok) throw new Error(scrub(r.err.trim().split("\n").pop()) ?? "jobs.mjs did not answer")
  return shapeJobs(JSON.parse(r.out))
}

export async function list(ctx) {
  const parts = { photos, posts, jobs }
  const done = await Promise.all(
    Object.entries(parts).map(async ([name, read]) => {
      try {
        return [name, await read(ctx)]
      } catch (e) {
        return [name, { error: scrub(e.message) ?? "failed" }]
      }
    }),
  )
  return Object.fromEntries(done)
}

// ── actions ────────────────────────────────────────────────────────────────────
const fail = (error) => ({ ok: false, error })

export async function act(ctx, verb, arg, { dry = false } = {}) {
  const log = path.join(ctx.state, "photos.log")
  if (verb === "make" || verb === "batch" || verb === "undo") {
    if (verb === "batch" ? arg !== undefined : !REF.test(arg ?? "")) return fail(verb === "batch" ? "batch takes no home" : "not a home code (K…)")
    const what = verb === "make" ? [`--id=${arg}`] : verb === "undo" ? [`--remove=${arg}`] : [`--limit=${BATCH}`]
    const argv = ["-s", "tt:photos", ...what, "--apply"]
    if (dry) return { ok: true, verb, dry_run: true, commands: [["pnpm", ...argv]] }
    try {
      await ctx.detach("pnpm", argv, { cwd: ctx.mkan, log })
    } catch (e) {
      return fail(`could not start: ${scrub(e.message)}`)
    }
    return { ok: true, verb, started: true }
  }
  if (verb === "log") {
    const text = fs.existsSync(log) ? fs.readFileSync(log, "utf8") : ""
    return { ok: true, verb, lines: text.split("\n").slice(-60).map((l) => scrub(l, 300) ?? "") }
  }
  if (!["post", "run", "pause", "resume"].includes(verb)) return fail("unknown action")
  if (verb === "post" && arg !== undefined) return fail("post takes nothing")
  const action = verb === "post" ? "run" : verb
  const key = verb === "post" ? POST_JOB : arg
  if (!key || key.startsWith("-")) return fail("which job?")
  let rows
  try {
    rows = await jobs(ctx)
  } catch (e) {
    return fail(scrub(e.message))
  }
  if (!rows.some((r) => r.key === key)) return fail(`${scrub(key, 80)} is not a Mkan job`)
  const argv = [JOBS, action, key, "--json"]
  if (dry) return { ok: true, verb, dry_run: true, commands: [["node", ...argv]] }
  const r = await ctx.exec(process.execPath, argv, { timeout: 90_000 })
  let answer = {}
  try {
    answer = JSON.parse(r.out)
  } catch {}
  return r.ok && answer.ok !== false ? { ok: true, verb } : fail(scrub(answer.error ?? r.err) ?? "jobs.mjs failed")
}

async function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith("--")))
  const [cmd, verb, arg, extra] = argv.filter((a) => !a.startsWith("--"))
  const ctx = makeCtx()
  if (cmd === "list") {
    console.log(JSON.stringify(await list(ctx), null, flags.has("--json") ? 0 : 2))
  } else if (cmd === "act" && extra === undefined) {
    const out = await act(ctx, verb, arg, { dry: flags.has("--dry-run") })
    console.log(flags.has("--json") ? JSON.stringify(out) : out.ok ? (out.lines?.join("\n") ?? JSON.stringify(out)) : out.error)
    if (!out.ok) process.exitCode = 1
  } else {
    console.error("usage: mkan.mjs list [--json] | act make|batch|undo|post|log|run|pause|resume [ref|key] [--json] [--dry-run]")
    process.exitCode = 2
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) await main(process.argv.slice(2))
