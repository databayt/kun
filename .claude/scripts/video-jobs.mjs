#!/usr/bin/env node
// video-jobs.mjs — the Video department's four jobs. Zero tokens: no model calls, Node built-ins only.
//
//   node .claude/scripts/video-jobs.mjs gates [--hours 24] [--json]
//       films whose next action is a human gate, oldest first, with the exact approve command. Informational: exit 0.
//   node .claude/scripts/video-jobs.mjs ready [--json]
//       produce readiness: the failing rows and the fix each names. Exit 0 when ready, 1 when not.
//   node .claude/scripts/video-jobs.mjs cdn [--json] [--offline]
//       shipped films (cdn.databayt.org/video/index.json) and the live tutorial clips (support videos.json) answer
//       HEAD with 200 and a sane content type. A 403/404 catalogue means nothing has shipped yet: exit 0.
//   node .claude/scripts/video-jobs.mjs prune [--days 14] [--include-unarchived] [--reel-src <dir>] [--apply --yes] [--json]
//       frees local video files that are safe to delete. A dry run unless BOTH --apply and --yes are given.
//       a. mkan reel sources: <MKAN_DIR|~/mkan>/scripts/crm/.data/tiktok-post/src/<videoId>.mp4, older than --days by
//          mtime and in no queue.json / pending.json of the last --days days. The lane re-downloads a missing file with
//          yt-dlp, or falls back to the CDN copy in archive.json. Only a file WITH a CDN copy is deleted, and only
//          after that copy answered 200 with the same size (every file, at delete time). A file with no CDN copy is
//          kept and counted on its own; --include-unarchived deletes those too (only TikTok can give them back).
//          Deleting needs the network: --offline with --apply is refused.
//       b. film masters: ~/media/_projects/<ID>/08-render (PRODUCE_HOME), only when the ledger says that version
//          shipped and its CDN files answer (--offline: never).
//
//       gates: a series film that waits only on a missing (or paused) standing approval is not listed per film: one row per series,
//       gate and template, with its `produce series sign|resume …` fix. A film at its own version gate is still listed by itself.
// Env: PRODUCE_HOME, MKAN_DIR, VIDEO_JOBS_PRODUCE (path to produce.mjs, tests), VIDEO_CDN_INDEX (catalogue URL).
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, "..", "..")
const PRODUCE = process.env.VIDEO_JOBS_PRODUCE || path.join(REPO, ".claude/skills/produce/scripts/produce.mjs")
const CATALOGUE = process.env.VIDEO_CDN_INDEX || "https://cdn.databayt.org/video/index.json"
const SUPPORT_VIDEOS = path.join(REPO, "src/lib/mcp/support/data/videos.json")
const DAY = 86400000
const TIMEOUT_MS = 10000

// ---------- pure helpers (exported, tested) ----------

export function fmtBytes(n) {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`
  return `${(n / 1024 ** 2).toFixed(1)} MB`
}

/** "2026-12-14" style day-folder name → its UTC midnight in ms, or null. */
export const dayFolderMs = (name) => (/^\d{4}-\d{2}-\d{2}$/.test(name) ? Date.parse(`${name}T00:00:00Z`) : null)

/** Every video id (8+ digits) mentioned in a queue/pending JSON text. Over-matching only holds more files back. */
export const videoIdsIn = (text) => new Set(String(text).match(/\d{8,}/g) ?? [])

/** The exact command that clears a gate. `film` is a `produce list --json` row (version, markets) or null. */
export function approveCommand(id, gate, film) {
  const version = film?.version || (/-v(\d+)$/i.exec(id) ? `V${/-v(\d+)$/i.exec(id)[1]}` : "Vnnn")
  const extra = gate === "version" && film?.markets?.length ? " --all" : gate === "publish" ? " --destination facebook" : ""
  return `node .claude/skills/produce/scripts/produce.mjs approve ${id} --gate ${gate} --version ${version} --by <login>${extra}`
}

/**
 * stalled rows + list rows → gate lines, oldest first. A `produce stalled` row with a `series` key is already one row for a whole
 * series (films that wait only on a missing or paused standing approval): it shows once, with the `produce series …` fix as its command.
 */
export function buildGates(stalled, list) {
  const byId = Object.fromEntries((list ?? []).map((f) => [f.id, f]))
  return [...(stalled ?? [])]
    .sort((a, b) => (a.since ?? "").localeCompare(b.since ?? ""))
    .map((s) => s.series
      ? { id: s.series, series: true, gate: s.gate, since: s.since, days: s.days, hours: s.hours, issue: null, films: s.films, text: s.text, command: `node .claude/skills/produce/scripts/produce.mjs ${s.fix}` }
      : { id: s.id, gate: s.gate, since: s.since, days: s.days, hours: s.hours, issue: s.issue ?? null, command: approveCommand(s.id, s.gate, byId[s.id]) })
}

export const waited = (g) => (g.days >= 1 ? `${g.days}d` : `${g.hours}h`)

/** readiness --json → the rows that make it not ready, each with the fix it names. */
export function failingRows(readiness) {
  const out = []
  for (const r of readiness?.rows ?? []) {
    if (r.level === "ok" || (!r.critical && r.level !== "fail")) continue
    const m = /\(([^)]*--fix[^)]*)\)/.exec(r.detail ?? "")
    const fix = m
      ? `node .claude/skills/produce/scripts/produce.mjs ${m[1]}`
      : /^disk/.test(r.name) ? "bash ~/.claude/scripts/disk.sh --dry-run (then --run)" : r.detail
    out.push({ name: r.name, level: r.level, critical: !!r.critical, detail: r.detail, fix })
  }
  return out
}

const EXT_TYPE = [[/\.mp4(\?|$)/i, /^video\//], [/\.webp(\?|$)/i, /^image\//], [/\.(png|jpe?g)(\?|$)/i, /^image\//], [/\.vtt(\?|$)/i, /^(text\/|application\/octet-stream|binary\/)/], [/\.json(\?|$)/i, /json|^text\//]]
/** Is `contentType` sane for what the URL's extension says it is? Unknown extensions pass. */
export function typeOk(url, contentType) {
  const ct = String(contentType ?? "").toLowerCase()
  for (const [ext, want] of EXT_TYPE) if (ext.test(url)) return want.test(ct)
  return true
}

/** One catalogue entry → the files it claims: legacy {master, poster, vtt:{lang}} urls. A manifest url is returned apart. */
export function urlsForEntry(entry) {
  const u = entry?.urls
  if (!u) return { files: [], manifest: null }
  const files = []
  if (u.master) files.push({ label: `${entry.id} master`, url: u.master })
  if (u.poster) files.push({ label: `${entry.id} poster`, url: u.poster })
  for (const [lang, url] of Object.entries(u.vtt ?? {})) files.push({ label: `${entry.id} captions ${lang}`, url })
  return { files, manifest: u.manifest ?? null }
}

/** A variant-mode manifest → every variant's stable master, poster, captions and its archive copy. */
export function urlsForManifest(id, manifest) {
  const files = []
  for (const v of manifest?.variants ?? []) {
    const u = v.urls ?? {}
    const tag = `${id}/${v.variant ?? "?"}`
    if (u.mp4) files.push({ label: `${tag} master`, url: u.mp4 })
    if (u.web) files.push({ label: `${tag} web`, url: u.web })
    if (u.poster) files.push({ label: `${tag} poster`, url: u.poster })
    if (u.vtt) files.push({ label: `${tag} captions`, url: u.vtt })
    if (u.archive) files.push({ label: `${tag} archive ${v.version ?? ""}`.trim(), url: u.archive })
  }
  return files
}

/** Up to n URLs of the live tutorial clips, spread evenly; `offset` rotates the pick (the day of the year). */
export function sampleClipUrls(videos, n = 10, offset = 0) {
  const files = []
  for (const v of videos ?? []) {
    if (v.url) files.push({ label: `clip ${v.id} video`, url: v.url })
    if (v.poster) files.push({ label: `clip ${v.id} poster`, url: v.poster })
    for (const c of v.captions ?? []) if (c.url) files.push({ label: `clip ${v.id} captions ${c.lang ?? ""}`.trim(), url: c.url })
  }
  if (files.length <= n) return files
  const step = files.length / n
  return Array.from({ length: n }, (_, i) => files[(Math.floor(i * step) + offset) % files.length])
}

/**
 * Which reel sources may go. files: [{name, bytes, mtimeMs}] (only `<digits>.mp4` count), archive: {videoId: cdnUrl},
 * heldIds: ids named by a queue/pending of the last `days` days. A file is prunable when it is older than `days` by
 * mtime and held by no queue; with onlyArchived it must also have a CDN copy.
 */
export function planReelPrune({ files, now, days = 14, heldIds = new Set(), archive = {}, onlyArchived = false }) {
  const cutoff = now - days * DAY
  const plan = { candidates: [], recent: [], queued: [], keptUnarchived: [], ignored: [] }
  for (const f of files) {
    const m = /^(\d{8,})\.mp4$/.exec(f.name)
    if (!m) { plan.ignored.push(f.name); continue }
    const id = m[1]
    const row = { name: f.name, id, bytes: f.bytes, mtimeMs: f.mtimeMs, archived: !!archive[id] }
    if (f.mtimeMs >= cutoff) plan.recent.push(row)
    else if (heldIds.has(id)) plan.queued.push(row)
    else if (onlyArchived && !row.archived) plan.keptUnarchived.push(row)
    else plan.candidates.push(row)
  }
  plan.candidates.sort((a, b) => a.mtimeMs - b.mtimeMs)
  return plan
}

export const sumBytes = (rows) => rows.reduce((s, r) => s + r.bytes, 0)

/**
 * The shipped masters of one film (project.json): the ledger says the variant's version is on the CDN.
 * Returns [{film, variant, version, file, urls}] where urls are the files the cdn check must see answer.
 */
export function shippedMasters(project, home) {
  const out = []
  if (!project?.id) return out
  const dir = path.join(home, project.id)
  const resolveIn = (f) => (path.isAbsolute(f) ? f : path.join(dir, f))
  for (const [vid, c] of Object.entries(project.cdn?.variants ?? {})) {
    if (!c || c.version !== project.version) continue
    const f = project.variantStages?.[vid]?.render?.file
    const urls = [c.urls?.mp4, c.urls?.archive].filter(Boolean)
    if (urls.length) out.push({ film: project.id, variant: vid, version: c.version, file: f ? resolveIn(f) : path.join(dir, "08-render", vid, "fb-9x16.mp4"), urls })
  }
  if (!out.length && project.cdn?.urls?.master && project.stages?.cdn?.status === "done") {
    const f = project.stages?.render?.file
    out.push({ film: project.id, variant: "-", version: project.version, file: f ? resolveIn(f) : path.join(dir, "08-render/masters/master.mp4"), urls: [project.cdn.urls.master] })
  }
  return out
}

/** Delete exactly `rows` from `dir`: regular files, direct children, name `<digits>.mp4`, still old. Returns {deleted, bytes, failed}. */
export function applyReelPrune(dir, rows, { now = Date.now(), days = 14 } = {}) {
  let deleted = 0, bytes = 0
  const failed = []
  for (const r of rows) {
    const p = path.join(dir, r.name)
    try {
      if (path.dirname(path.resolve(p)) !== path.resolve(dir) || !/^\d{8,}\.mp4$/.test(r.name)) throw new Error("not a reel source")
      const st = fs.lstatSync(p)
      if (!st.isFile() || st.mtimeMs >= now - days * DAY) throw new Error("changed since the list")
      fs.unlinkSync(p)
      deleted++
      bytes += st.size
    } catch (e) {
      failed.push(`${r.name}: ${e.message}`)
    }
  }
  return { deleted, bytes, failed }
}

// ---------- impure helpers ----------

function args(argv) {
  const o = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith("--")) { o._.push(a); continue }
    const k = a.slice(2)
    if (["hours", "days", "reel-src"].includes(k)) o[k] = argv[++i]
    else o[k] = true
  }
  return o
}

function runProduce(sub) {
  const r = spawnSync(process.execPath, [PRODUCE, ...sub], { encoding: "utf8", timeout: 60000, maxBuffer: 16 * 1024 * 1024 })
  let json = null
  try { json = JSON.parse(r.stdout) } catch { /* not json */ }
  return { status: r.status, json, err: (r.stderr || r.stdout || "").trim().split("\n").slice(-3).join(" | ") }
}

// VIDEO_JOBS_CDN_STUB=<json file> (tests only): { "<url>": { status, type, length } }; any other URL answers 404.
const CDN_STUB = process.env.VIDEO_JOBS_CDN_STUB || ""
async function head(url, method = "HEAD") {
  if (CDN_STUB) {
    const hit = readJson(CDN_STUB, {})[url]
    return hit ? { status: hit.status ?? 200, type: hit.type ?? "", length: hit.length ?? null } : { status: 404, type: "", length: null }
  }
  try {
    const res = await fetch(url, { method, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (method === "GET") await res.arrayBuffer().catch(() => {})
    return { status: res.status, type: res.headers.get("content-type") ?? "", length: Number(res.headers.get("content-length") ?? 0) || null }
  } catch (e) {
    return { status: 0, type: "", length: null, err: e?.cause?.code || e?.name || String(e) }
  }
}

async function checkAll(files, limit = 5) {
  const results = new Array(files.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, files.length) }, async () => {
    while (next < files.length) {
      const i = next++
      const r = await head(files[i].url)
      const ok = r.status === 200 && typeOk(files[i].url, r.type)
      results[i] = { ...files[i], status: r.status, type: r.type, length: r.length, ok, why: ok ? "" : r.status === 200 ? `type ${r.type || "none"}` : r.err || `HTTP ${r.status}` }
    }
  }))
  return results
}

const out = (o, json, text) => console.log(json ? JSON.stringify(o, null, 2) : text)

// ---------- verbs ----------

function gates(o) {
  const hours = Number(o.hours) || 24
  const s = runProduce(["stalled", "--hours", String(hours), "--json"])
  if (!Array.isArray(s.json)) { console.error(`gates: could not read produce stalled (${s.err})`); return 1 }
  const l = runProduce(["list", "--json"])
  const list = buildGates(s.json, Array.isArray(l.json) ? l.json : [])
  if (o.json) { console.log(JSON.stringify({ gates: list }, null, 2)); return 0 }
  if (!list.length) { console.log(`no film waits on a human gate for more than ${hours}h`); return 0 }
  const films = list.reduce((n, g) => n + (g.films ?? 1), 0)
  console.log(`${films} film${films === 1 ? "" : "s"} waiting on a person, oldest first`)
  for (const g of list) console.log(g.series ? `${g.text}  ${waited(g)}\n  ${g.command}` : `${g.id}  ${g.gate}  ${waited(g)}${g.issue ? `  ${g.issue}` : ""}\n  ${g.command}`)
  return 0
}

function ready(o) {
  const r = runProduce(["readiness", "--json"])
  if (!r.json?.rows) { console.error(`ready: could not read produce readiness (${r.err})`); return 1 }
  const failing = failingRows(r.json)
  if (o.json) console.log(JSON.stringify({ ok: !!r.json.ok, failing }, null, 2))
  else if (r.json.ok) console.log("ready: every critical check passes")
  else {
    console.log(`NOT ready: ${failing.filter((f) => f.critical).map((f) => f.name).join(", ")}`)
    for (const f of failing) console.log(`${f.level.toUpperCase()}  ${f.name}: ${f.detail}\n  fix: ${f.fix}`)
  }
  return r.json.ok ? 0 : 1
}

async function cdnReport(offline) {
  const rep = { catalogue: CATALOGUE, state: "", shipped: [], clips: [], checked: 0, failed: [] }
  if (offline) return { ...rep, state: "offline: network skipped" }
  const cat = await head(CATALOGUE, "GET")
  // No catalogue yet (no film has shipped) is not a failure; the tutorial clips below are still checked.
  const none = cat.status === 403 || cat.status === 404
  let index = null
  if (cat.status === 200) {
    try { index = await (await fetch(CATALOGUE, { signal: AbortSignal.timeout(TIMEOUT_MS) })).json() } catch { /* handled below */ }
  }
  if (none) {
    rep.state = `nothing shipped yet (catalogue HTTP ${cat.status})`
  } else if (!index) {
    rep.failed.push({ label: "catalogue", url: CATALOGUE, status: cat.status, why: cat.err || `HTTP ${cat.status}, not json` })
  } else {
    let files = []
    for (const e of index.videos ?? []) {
      const { files: f, manifest } = urlsForEntry(e)
      files.push(...f)
      if (manifest) {
        try {
          const m = await (await fetch(manifest, { signal: AbortSignal.timeout(TIMEOUT_MS) })).json()
          files.push({ label: `${e.id} manifest`, url: manifest }, ...urlsForManifest(e.id, m))
        } catch { rep.failed.push({ label: `${e.id} manifest`, url: manifest, status: 0, why: "unreadable" }) }
      }
    }
    rep.state = `${(index.videos ?? []).length} film(s) in the catalogue`
    rep.shipped = await checkAll(files)
  }
  let clips = []
  try { clips = JSON.parse(fs.readFileSync(SUPPORT_VIDEOS, "utf8")) } catch { /* no clips file */ }
  const doy = Math.floor((Date.now() - Date.UTC(new Date().getUTCFullYear(), 0, 0)) / DAY)
  rep.clips = await checkAll(sampleClipUrls(clips, 10, doy))
  const all = [...rep.shipped, ...rep.clips]
  rep.checked = all.length
  rep.failed.push(...all.filter((r) => !r.ok))
  return rep
}

async function cdn(o) {
  const rep = await cdnReport(!!o.offline)
  if (o.json) console.log(JSON.stringify(rep, null, 2))
  else {
    console.log(`cdn: ${rep.state || "catalogue ok"}`)
    for (const f of rep.failed) console.log(`FAIL ${f.label}: ${f.why} ${f.url}`)
    if (!o.offline) console.log(`cdn: ${rep.checked} file(s) checked (${rep.shipped.length} shipped, ${rep.clips.length} clips), ${rep.failed.length} failed`)
  }
  return rep.failed.length ? 1 : 0
}

function readJson(p, d) { try { return JSON.parse(fs.readFileSync(p, "utf8")) } catch { return d } }

function reelPlan(o, now) {
  const mkan = process.env.MKAN_DIR || path.join(os.homedir(), "mkan")
  const dir = path.resolve(o["reel-src"] || path.join(mkan, "scripts/crm/.data/tiktok-post/src"))
  const data = path.dirname(dir)
  const days = o.days !== undefined ? Number(o.days) : 14
  const files = []
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      try { const st = fs.lstatSync(path.join(dir, name)); if (st.isFile()) files.push({ name, bytes: st.size, mtimeMs: st.mtimeMs }) } catch { /* vanished */ }
    }
  }
  let held = new Set()
  if (fs.existsSync(data)) {
    for (const d of fs.readdirSync(data)) {
      const ms = dayFolderMs(d)
      if (ms === null || ms < now - (days + 1) * DAY) continue
      for (const f of ["queue.json", "pending.json"]) {
        try { held = new Set([...held, ...videoIdsIn(fs.readFileSync(path.join(data, d, f), "utf8"))]) } catch { /* no such file */ }
      }
    }
  }
  const archive = readJson(path.join(data, "archive.json"), {})
  return { dir, days, exists: fs.existsSync(dir), plan: planReelPrune({ files, now, days, heldIds: held, archive, onlyArchived: !o["include-unarchived"] }) }
}

async function masterPlan(o) {
  const home = process.env.PRODUCE_HOME || path.join(os.homedir(), "media", "_projects")
  const res = { home, films: 0, shipped: 0, files: [], held: [] }
  if (!fs.existsSync(home)) return res
  for (const d of fs.readdirSync(home)) {
    if (d.startsWith("_")) continue // _series, _index: the ledger's own folders, not films
    const p = readJson(path.join(home, d, "project.json"), null)
    if (!p) continue
    res.films++
    for (const m of shippedMasters(p, home)) {
      res.shipped++
      if (!fs.existsSync(m.file)) continue
      const bytes = fs.statSync(m.file).size
      if (o.offline) { res.held.push({ ...m, bytes, why: "offline: cdn not checked" }); continue }
      const checks = await checkAll(m.urls.map((url) => ({ label: m.film, url })))
      const bad = checks.find((c) => !c.ok)
      const master = checks[0]
      if (bad) res.held.push({ ...m, bytes, why: `cdn check failed: ${bad.why} ${bad.url}` })
      else if (master.length && master.length !== bytes) res.held.push({ ...m, bytes, why: `cdn copy is ${master.length} bytes, local ${bytes}` })
      else res.files.push({ ...m, bytes })
    }
  }
  return res
}

async function prune(o) {
  const now = Date.now()
  const apply = !!(o.apply && o.yes)
  if (apply && o.offline) {
    console.error("prune: deleting needs the CDN check of every file; drop --offline")
    return 2
  }
  const { dir, days, exists, plan } = reelPlan(o, now)
  const masters = await masterPlan(o)
  if (o["check-archive"] && !o.offline) {
    const sample = sampleCdn(plan.candidates.filter((c) => c.archived), 10)
    plan.archiveCheck = (await checkAll(sample.map((c) => ({ label: c.id, url: readJson(path.join(path.dirname(dir), "archive.json"), {})[c.id] })))).map((r) => ({ id: r.label, ok: r.ok, why: r.why }))
  }
  const cand = plan.candidates
  const archived = cand.filter((c) => c.archived), unarchived = cand.filter((c) => !c.archived)
  const totalBytes = sumBytes(cand) + sumBytes(masters.files)
  const report = {
    dryRun: !apply,
    reelSources: {
      dir, exists, days, count: cand.length, bytes: sumBytes(cand),
      archived: { count: archived.length, bytes: sumBytes(archived) }, unarchived: { count: unarchived.length, bytes: sumBytes(unarchived) },
      heldByQueue: { count: plan.queued.length, bytes: sumBytes(plan.queued) }, newerThanDays: { count: plan.recent.length, bytes: sumBytes(plan.recent) },
      keptNoCdnCopy: { count: plan.keptUnarchived.length, bytes: sumBytes(plan.keptUnarchived) },
      ...(plan.archiveCheck ? { archiveCheck: plan.archiveCheck } : {}),
      files: cand.slice(0, 50).map((c) => ({ name: c.name, bytes: c.bytes, archived: c.archived })),
    },
    masters: { home: masters.home, films: masters.films, shipped: masters.shipped, count: masters.files.length, bytes: sumBytes(masters.files), held: masters.held.map((h) => ({ film: h.film, variant: h.variant, why: h.why })), files: masters.files.slice(0, 50).map((f) => ({ film: f.film, variant: f.variant, file: f.file, bytes: f.bytes })) },
    totalBytes,
  }
  let done = null
  if (apply) {
    // Every file's CDN copy is fetched and its size compared before the local file goes. A file with no CDN copy is
    // in the list only with --include-unarchived.
    const urls = readJson(path.join(path.dirname(dir), "archive.json"), {})
    const urlOf = (id) => (typeof urls[id] === "string" ? urls[id] : urls[id]?.url)
    const checks = await checkAll(archived.map((c) => ({ label: c.id, url: urlOf(c.id) })), 8)
    const verified = [], keptUnverified = []
    checks.forEach((r, i) => {
      const c = archived[i]
      if (r.ok && r.length === c.bytes) verified.push(c)
      else keptUnverified.push({ name: c.name, why: r.ok ? `cdn copy is ${r.length ?? "?"} bytes, local ${c.bytes}` : `cdn check failed: ${r.why}` })
    })
    done = applyReelPrune(dir, [...verified, ...unarchived], { now, days })
    done.keptUnverified = keptUnverified
    let mb = 0
    for (const f of masters.files) {
      try { fs.unlinkSync(f.file); done.deleted++; mb += f.bytes } catch (e) { done.failed.push(`${f.file}: ${e.message}`) }
    }
    done.bytes += mb
    report.deleted = done
  }
  if (o.json) { console.log(JSON.stringify(report, null, 2)); return done?.failed.length ? 1 : 0 }
  const r = report.reelSources
  console.log(apply ? "prune: APPLYING" : "prune: dry run, nothing is deleted")
  console.log(`reel sources (${dir}${exists ? "" : ", missing"})`)
  console.log(`  would delete ${r.count} file(s), ${fmtBytes(r.bytes)}: older than ${days} days, in no recent queue`)
  console.log(`    with a CDN copy:  ${r.archived.count} (${fmtBytes(r.archived.bytes)}); each copy is checked (200, same size) before its local file goes`)
  if (r.unarchived.count) console.log(`    NO CDN copy:      ${r.unarchived.count} (${fmtBytes(r.unarchived.bytes)}) --include-unarchived: only TikTok can give these back, and a removed video is gone for good`)
  console.log(`  kept: ${r.heldByQueue.count} held by a queue (${fmtBytes(r.heldByQueue.bytes)}), ${r.newerThanDays.count} newer than ${days} days (${fmtBytes(r.newerThanDays.bytes)}), ${r.keptNoCdnCopy.count} old with no CDN copy (${fmtBytes(r.keptNoCdnCopy.bytes)})`)
  if (plan.archiveCheck) console.log(`  cdn copies sampled: ${plan.archiveCheck.filter((c) => c.ok).length}/${plan.archiveCheck.length} answer`)
  if (unarchived.length) {
    console.log("  no CDN copy, biggest first (first 10):")
    for (const f of [...unarchived].sort((a, b) => b.bytes - a.bytes).slice(0, 10)) console.log(`    ${f.name}  ${fmtBytes(f.bytes)}`)
  }
  console.log("film masters")
  if (!masters.shipped) console.log(`  no shipped film (${masters.films} film(s) in ${masters.home}); nothing to free`)
  else {
    console.log(`  would delete ${masters.files.length} master(s), ${fmtBytes(sumBytes(masters.files))}: shipped and the CDN answers`)
    for (const h of masters.held) console.log(`  kept ${h.film}/${h.variant}: ${h.why}`)
  }
  console.log(`total ${apply ? "freed" : "would free"}: ${fmtBytes(apply ? done.bytes : totalBytes)}`)
  if (apply) {
    console.log(`deleted ${done.deleted} file(s)`)
    for (const f of done.failed) console.log(`  failed ${f}`)
    if (done.keptUnverified.length) console.log(`  kept ${done.keptUnverified.length} file(s) whose CDN copy did not check out (first: ${done.keptUnverified[0].name}: ${done.keptUnverified[0].why})`)
  }
  else if (o.apply || o.yes) console.log("not applied: deleting needs BOTH --apply and --yes")
  else console.log("to delete: add --apply --yes (read the list first)")
  return done?.failed.length ? 1 : 0
}

const sampleCdn = (rows, n) => (rows.length <= n ? rows : Array.from({ length: n }, (_, i) => rows[Math.floor((i * rows.length) / n)]))

// ---------- main ----------

const VERBS = { gates, ready, cdn, prune }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const o = args(process.argv.slice(2))
  const verb = o._[0]
  if (!VERBS[verb]) {
    console.error("usage: video-jobs.mjs <gates|ready|cdn|prune> [--json] ...  (see the header of this file)")
    process.exit(2)
  }
  process.exit(await VERBS[verb](o))
}
