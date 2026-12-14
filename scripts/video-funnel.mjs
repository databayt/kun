#!/usr/bin/env node
// video-funnel — makes a shipped film the video the sales funnel sends. Zero tokens, Node built-ins only.
// The funnel's `{video}` blank is filled from `media.video` ({ id, url, poster, seconds }) in the variants
// file of the brand's funnel (hogwarts: scripts/funnel/templates/variants.json). This script is the one
// door that changes it from the video ledger, and it writes nothing unless told to.
//
//   node scripts/video-funnel.mjs show [--funnel <variants.json>] [--offline]
//        the current media.video, and whether its URL answers (one HEAD request, 8 s; --offline skips it)
//   node scripts/video-funnel.mjs link <film-id> --variant <v> [--funnel <variants.json>] [--apply]
//        reads the shipped master, poster and length of one variant from the ledger (`produce status --json`,
//        then the film's own project record for the shipped URLs), prints the before and after of
//        media.video, and writes only with --apply. Refuses (one line, exit 1) when the variant is not
//        shipped, its URL is not on cdn.databayt.org, the version gate is not approved, the poster is
//        missing or the length is unknown. The new id is <film id>@<variant>@<revision>.
//        --funnel is optional for a hogwarts film (~/hogwarts/...) and required for any other brand.
//
// There is no unlink: a person reverts with git. The CRM is never touched.

import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))
const PRODUCE = join(HERE, "..", ".claude", "skills", "produce", "scripts", "produce.mjs")
export const CDN_HOST = "cdn.databayt.org"
export const HOGWARTS_FUNNEL = join(homedir(), "hogwarts", "scripts", "funnel", "templates", "variants.json")

// ---- pure parts (tested) ---------------------------------------------------------------------------------------

export const onCdn = (u) => {
  try {
    const x = new URL(u)
    return x.protocol === "https:" && x.hostname === CDN_HOST
  } catch {
    return false
  }
}

// film: { id, variant, version, shipped, approved, url, poster, seconds } -> { ok: true } | { ok: false, reason }
export function validateLink(film) {
  const who = `${film.id}@${film.variant}`
  if (!film.shipped) return { ok: false, reason: `${who} is not shipped (produce ship ${film.id} --variant ${film.variant})` }
  if (!film.url || !onCdn(film.url)) return { ok: false, reason: `${who} has no URL on ${CDN_HOST} (got ${film.url || "none"})` }
  if (!film.approved) return { ok: false, reason: `${who} has no approved version gate (produce approve ${film.id} --version ${film.version || "Vnnn"} --by <login> --variant ${film.variant})` }
  if (!film.poster) return { ok: false, reason: `${who} has no poster` }
  if (!onCdn(film.poster)) return { ok: false, reason: `${who} poster is not on ${CDN_HOST} (got ${film.poster})` }
  if (!Number.isFinite(film.seconds) || film.seconds <= 0) return { ok: false, reason: `${who} has no known length in seconds` }
  return { ok: true }
}

export const revisionOf = (film) => String(film.version || "v001").toLowerCase()

// the new media.video; key order matches the variants file: id, url, poster, seconds
export const nextVideo = (film) => ({
  id: `${film.id}@${film.variant}@${revisionOf(film)}`,
  url: film.url,
  poster: film.poster,
  seconds: Math.round(film.seconds),
})

// a unified before/after of one JSON object (the object's lines are the whole hunk)
export function diffVideo(before, after, file = "variants.json") {
  const lines = (o) => (o ? JSON.stringify(o, null, 2).split("\n") : ["null"])
  const a = lines(before), b = lines(after)
  const out = [`--- ${file} (media.video, now)`, `+++ ${file} (media.video, after link)`, `@@ -1,${a.length} +1,${b.length} @@`]
  if (JSON.stringify(before) === JSON.stringify(after)) return [...out.slice(0, 2), "(no change)"].join("\n")
  const same = (i) => a[i] !== undefined && a[i] === b[i]
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (same(i)) out.push(` ${a[i]}`)
    else {
      if (a[i] !== undefined) out.push(`-${a[i]}`)
      if (b[i] !== undefined) out.push(`+${b[i]}`)
    }
  }
  return out.join("\n")
}

// the variants file with media.video replaced; every other byte of its structure is kept (2-space JSON, final newline)
export function withVideo(doc, video) {
  return { ...doc, media: { ...(doc.media ?? {}), video } }
}
export const serialize = (doc) => JSON.stringify(doc, null, 2) + "\n"

// the ledger's answer for one variant, from `produce status --json` and the film's project record.
// status.variants[].stages.{cdn,approval}; status.gates.version; the shipped files in project.cdn.variants[v].
export function filmFrom(status, project, variant) {
  const v = (status?.variants ?? []).find((x) => x.id === variant)
  const shipRec = project?.cdn?.variants?.[variant] ?? null
  const done = (s) => ["done", "passed", "approved"].includes(String(s))
  const urls = shipRec?.urls ?? {}
  // `ship` records durationSec; the other names are older ledgers
  const seconds = Number(shipRec?.durationSec ?? shipRec?.seconds ?? shipRec?.durationSeconds ?? shipRec?.duration ?? NaN)
  return {
    id: status?.id,
    variant,
    known: !!v,
    version: shipRec?.version ?? status?.version,
    shipped: !!v && done(v.stages?.cdn) && !!shipRec,
    approved: !!status?.gates?.version && !!v && done(v.stages?.approval),
    // a link is opened on a phone: the web rendition (720 px, faststart) when the film shipped one, else the master
    url: urls.web ?? urls.mp4 ?? urls.video ?? urls.master ?? shipRec?.url ?? null,
    poster: urls.poster ?? shipRec?.poster ?? null,
    seconds,
  }
}

// ---- side parts -------------------------------------------------------------------------------------------------

const readJson = (f) => JSON.parse(readFileSync(f, "utf8"))

export function readLedger(id, variant, run = spawnSync) {
  const r = run("node", [PRODUCE, "status", id, "--json"], { encoding: "utf8" })
  if (r.status !== 0) throw new Error(`no film ${id} in the ledger`)
  const status = JSON.parse(r.stdout)
  const pf = status.paths?.project
  const project = pf && existsSync(pf) ? readJson(pf) : null
  const film = filmFrom(status, project, variant)
  if (!film.known) throw new Error(`${id} has no variant ${variant} (its variants: ${(status.variants ?? []).map((x) => x.id).join(", ")})`)
  if (film.shipped && !Number.isFinite(film.seconds) && film.url) film.seconds = probeSeconds(film.url, run)
  return film
}

function probeSeconds(url, run = spawnSync) {
  const r = run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", url], { encoding: "utf8", timeout: 20000 })
  const n = Number(String(r.stdout ?? "").trim())
  return Number.isFinite(n) ? n : NaN
}

export function funnelPath(film, flag) {
  if (flag) return resolve(flag)
  if (String(film?.id ?? "").startsWith("hogwarts-")) return HOGWARTS_FUNNEL
  return null
}

// link: returns { ok, text, wrote }. read injects the ledger so tests need no real film.
export function link({ id, variant, funnel, apply = false, read = readLedger }) {
  let film
  try {
    film = read(id, variant)
  } catch (e) {
    return { ok: false, text: e.message, wrote: false }
  }
  const file = funnelPath(film, funnel)
  if (!file) return { ok: false, text: `${id} is not a hogwarts film: pass --funnel <path to its variants.json>`, wrote: false }
  const v = validateLink(film)
  if (!v.ok) return { ok: false, text: v.reason, wrote: false }
  if (!existsSync(file)) return { ok: false, text: `no funnel file at ${file}`, wrote: false }
  const doc = readJson(file)
  const after = nextVideo(film)
  const text = diffVideo(doc.media?.video ?? null, after, file)
  if (!apply) return { ok: true, text: `${text}\n(dry run: nothing written; add --apply)`, wrote: false }
  writeFileSync(file, serialize(withVideo(doc, after)))
  return { ok: true, text: `${text}\nwrote ${file}`, wrote: true }
}

export async function show({ funnel = HOGWARTS_FUNNEL, offline = false, head = headOk }) {
  if (!existsSync(funnel)) return { ok: false, text: `no funnel file at ${funnel}` }
  const video = readJson(funnel).media?.video ?? null
  if (!video) return { ok: true, text: `${funnel}\nmedia.video: none` }
  const answer = offline ? "not checked (--offline)" : await head(video.url)
  return { ok: true, text: `${funnel}\n${JSON.stringify(video, null, 2)}\nURL: ${answer}${onCdn(video.url) ? "" : "  (not on " + CDN_HOST + ": the app will not show it)"}` }
}

async function headOk(url) {
  try {
    const r = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(8000) })
    return `${r.status} ${r.headers.get("content-type") ?? ""}`.trim()
  } catch (e) {
    return `no answer (${e.name === "TimeoutError" ? "timeout" : e.message})`
  }
}

function args(argv) {
  const pos = [], opt = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith("--")) pos.push(a)
    else if (["apply", "offline"].includes(a.slice(2))) opt[a.slice(2)] = true
    else opt[a.slice(2)] = argv[++i]
  }
  return { pos, opt }
}

async function main() {
  const { pos, opt } = args(process.argv.slice(2))
  const [cmd, id] = pos
  let r
  if (cmd === "show") r = await show({ funnel: opt.funnel ? resolve(opt.funnel) : HOGWARTS_FUNNEL, offline: !!opt.offline })
  else if (cmd === "link" && id && opt.variant) r = link({ id, variant: opt.variant, funnel: opt.funnel, apply: !!opt.apply })
  else {
    console.error("usage: video-funnel show [--funnel <path>] [--offline] | link <film-id> --variant <v> [--funnel <path>] [--apply]")
    process.exit(2)
  }
  console.log(r.ok ? r.text : `refused: ${r.text}`)
  process.exit(r.ok ? 0 : 1)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
