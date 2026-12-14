// node --test .claude/scripts/video-jobs.test.mjs
// Pure functions, plus the prune CLI against a temp directory only (never a real reel folder).
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  applyReelPrune, approveCommand, buildGates, failingRows, fmtBytes, planReelPrune, sampleClipUrls, shippedMasters,
  typeOk, urlsForEntry, urlsForManifest, videoIdsIn,
} from "./video-jobs.mjs"

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "video-jobs.mjs")
const DAY = 86400000
const NOW = Date.UTC(2026, 11, 14)
const file = (id, ageDays, bytes = 1000) => ({ name: `${id}.mp4`, bytes, mtimeMs: NOW - ageDays * DAY })

test("fmtBytes", () => {
  assert.equal(fmtBytes(5 * 1024 ** 2), "5.0 MB")
  assert.equal(fmtBytes(3 * 1024 ** 3), "3.00 GB")
})

test("videoIdsIn finds long ids only", () => {
  const ids = videoIdsIn('{"id": 7391, "u": "https://x/tiktok/7718471102309092609/1.jpg"}')
  assert.ok(ids.has("7718471102309092609"))
  assert.ok(!ids.has("7391"))
})

test("planReelPrune: age, queue hold, archive split, only-archived", () => {
  const files = [file("11111111", 30), file("22222222", 30), file("33333333", 3), file("44444444", 40), { name: "notes.txt", bytes: 1, mtimeMs: 0 }]
  const heldIds = new Set(["22222222"])
  const archive = { 11111111: "https://cdn/x.mp4" }
  const p = planReelPrune({ files, now: NOW, days: 14, heldIds, archive })
  assert.deepEqual(p.candidates.map((c) => c.id), ["44444444", "11111111"]) // oldest first
  assert.deepEqual(p.candidates.map((c) => c.archived), [false, true])
  assert.deepEqual(p.queued.map((c) => c.id), ["22222222"])
  assert.deepEqual(p.recent.map((c) => c.id), ["33333333"])
  assert.deepEqual(p.ignored, ["notes.txt"])
  const o = planReelPrune({ files, now: NOW, days: 14, heldIds, archive, onlyArchived: true })
  assert.deepEqual(o.candidates.map((c) => c.id), ["11111111"])
  assert.deepEqual(o.keptUnarchived.map((c) => c.id), ["44444444"])
})

test("a queued id is never a candidate even when old and archived", () => {
  const p = planReelPrune({ files: [file("55555555", 99)], now: NOW, heldIds: new Set(["55555555"]), archive: { 55555555: "u" } })
  assert.equal(p.candidates.length, 0)
})

test("approveCommand and buildGates: oldest first, variant films get --all", () => {
  const list = [{ id: "a-v001", version: "V001", markets: ["sd"] }]
  assert.match(approveCommand("a-v001", "version", list[0]), /--gate version --version V001 --by <login> --all$/)
  assert.match(approveCommand("a-v001", "publish", list[0]), /--destination facebook$/)
  assert.match(approveCommand("b-v002", "script", null), /--version V002/)
  const g = buildGates([{ id: "b", gate: "look", since: "2026-12-04", days: 9 }, { id: "a-v001", gate: "script", since: "2026-11-22", days: 21 }], list)
  assert.deepEqual(g.map((x) => x.id), ["a-v001", "b"])
})

test("failingRows names the fix", () => {
  const rows = failingRows({ ok: false, rows: [
    { name: "ffmpeg", level: "ok", critical: true, detail: "x" },
    { name: "playwright browsers", level: "fail", critical: true, detail: "missing webkit (readiness --fix)" },
    { name: "Kun.app", level: "warn", critical: false, detail: "old" },
    { name: "disk free on /", level: "warn", critical: true, detail: "13 GB" },
  ] })
  assert.deepEqual(rows.map((r) => r.name), ["playwright browsers", "disk free on /"])
  assert.match(rows[0].fix, /readiness --fix$/)
  assert.match(rows[1].fix, /disk\.sh/)
})

test("typeOk and url extraction", () => {
  assert.ok(typeOk("https://c/x.mp4?v=1", "video/mp4"))
  assert.ok(!typeOk("https://c/x.mp4", "application/xml"))
  assert.ok(typeOk("https://c/a.vtt", "text/vtt"))
  assert.ok(!typeOk("https://c/p.webp", "text/html"))
  const e = urlsForEntry({ id: "f", urls: { master: "m.mp4", poster: "p.webp", vtt: { ar: "a.vtt" }, manifest: "man.json" } })
  assert.equal(e.files.length, 3)
  assert.equal(e.manifest, "man.json")
  assert.deepEqual(urlsForEntry({ id: "f", urls: null }), { files: [], manifest: null })
  const m = urlsForManifest("f", { variants: [{ variant: "sd-ar", version: "V001", urls: { mp4: "1", poster: "2", vtt: "3", archive: "4" } }] })
  assert.equal(m.length, 4)
})

test("sampleClipUrls caps at n", () => {
  const clips = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, url: `u${i}`, poster: `p${i}`, captions: [{ lang: "ar", url: `v${i}` }] }))
  assert.equal(sampleClipUrls(clips, 10, 3).length, 10)
  assert.equal(sampleClipUrls(clips.slice(0, 2), 10).length, 6)
})

test("shippedMasters: only the version the ledger says shipped", () => {
  const p = { id: "f-v001", version: "V001", cdn: { variants: { "sd-ar": { version: "V001", urls: { mp4: "https://c/m.mp4", archive: "https://c/a.mp4" } }, old: { version: "V000", urls: { mp4: "x" } } } } }
  const m = shippedMasters(p, "/h")
  assert.equal(m.length, 1)
  assert.equal(m[0].file, path.join("/h", "f-v001", "08-render", "sd-ar", "fb-9x16.mp4"))
  assert.deepEqual(shippedMasters({ id: "x", version: "V001", stages: {} }, "/h"), [])
})

// ---- the CLI, only ever against a temp directory ----

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "video-jobs-"))
  const data = path.join(root, "tiktok-post")
  const src = path.join(data, "src")
  fs.mkdirSync(src, { recursive: true })
  const make = (id, ageDays) => {
    const f = path.join(src, `${id}.mp4`)
    fs.writeFileSync(f, "x".repeat(2048))
    const t = new Date(Date.now() - ageDays * DAY)
    fs.utimesSync(f, t, t)
  }
  make("10000001", 40) // old, archived          -> goes
  make("10000002", 40) // old, no cdn copy       -> goes unless --only-archived
  make("10000003", 40) // old but queued today   -> kept
  make("10000004", 2) //  recent                 -> kept
  fs.writeFileSync(path.join(src, "notes.txt"), "keep")
  const day = new Date().toISOString().slice(0, 10)
  fs.mkdirSync(path.join(data, day))
  fs.writeFileSync(path.join(data, day, "queue.json"), JSON.stringify([{ photoUrls: ["https://cdn/uploads/tiktok/10000003/1.jpg"] }]))
  fs.writeFileSync(path.join(data, day, "pending.json"), "{}")
  fs.writeFileSync(path.join(data, "archive.json"), JSON.stringify({ 10000001: "https://cdn/10000001.mp4" }))
  const home = path.join(root, "projects")
  fs.mkdirSync(home)
  // the CDN, stubbed: the archived file's copy answers with the local size unless a test says otherwise
  const stub = path.join(root, "cdn.json")
  const cdn = (length = 2048, status = 200) => fs.writeFileSync(stub, JSON.stringify({ "https://cdn/10000001.mp4": { status, type: "video/mp4", length } }))
  cdn()
  return { root, src, home, stub, cdn }
}

const cli = (fx, extra) => spawnSync(process.execPath, [SCRIPT, "prune", "--reel-src", fx.src, "--json", ...extra], { encoding: "utf8", env: { ...process.env, PRODUCE_HOME: fx.home, VIDEO_JOBS_CDN_STUB: fx.stub } })
const left = (fx) => fs.readdirSync(fx.src).sort()

test("prune dry run, --apply alone and --yes alone delete nothing", () => {
  const fx = fixture()
  try {
    const before = left(fx)
    for (const extra of [[], ["--apply"], ["--yes"]]) {
      const r = cli(fx, extra)
      assert.equal(r.status, 0, r.stderr)
      const j = JSON.parse(r.stdout)
      assert.equal(j.dryRun, true)
      assert.equal(j.reelSources.count, 1)
      assert.equal(j.reelSources.archived.count, 1)
      assert.equal(j.reelSources.unarchived.count, 0)
      assert.equal(j.reelSources.keptNoCdnCopy.count, 1)
      assert.equal(j.reelSources.heldByQueue.count, 1)
      assert.equal(j.masters.shipped, 0)
      assert.deepEqual(left(fx), before)
    }
  } finally { fs.rmSync(fx.root, { recursive: true, force: true }) }
})

test("prune --apply --yes deletes only the file whose CDN copy answers with the same size", () => {
  const fx = fixture()
  try {
    const r = cli(fx, ["--apply", "--yes"])
    assert.equal(r.status, 0, r.stderr)
    const j = JSON.parse(r.stdout)
    assert.equal(j.dryRun, false)
    assert.equal(j.deleted.deleted, 1)
    assert.deepEqual(left(fx), ["10000002.mp4", "10000003.mp4", "10000004.mp4", "notes.txt"])
  } finally { fs.rmSync(fx.root, { recursive: true, force: true }) }
})

test("prune keeps a file whose CDN copy is missing or has another size", () => {
  for (const [length, status] of [[100, 200], [2048, 404]]) {
    const fx = fixture()
    try {
      const before = left(fx)
      fx.cdn(length, status)
      const j = JSON.parse(cli(fx, ["--apply", "--yes"]).stdout)
      assert.equal(j.deleted.deleted, 0)
      assert.equal(j.deleted.keptUnverified.length, 1)
      assert.deepEqual(left(fx), before)
    } finally { fs.rmSync(fx.root, { recursive: true, force: true }) }
  }
})

test("prune --include-unarchived --apply --yes also deletes the file with no CDN copy", () => {
  const fx = fixture()
  try {
    const r = cli(fx, ["--include-unarchived", "--apply", "--yes"])
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(left(fx), ["10000003.mp4", "10000004.mp4", "notes.txt"])
  } finally { fs.rmSync(fx.root, { recursive: true, force: true }) }
})

test("prune --offline --apply --yes is refused: deleting needs the CDN check", () => {
  const fx = fixture()
  try {
    const before = left(fx)
    const r = cli(fx, ["--offline", "--apply", "--yes"])
    assert.equal(r.status, 2)
    assert.deepEqual(left(fx), before)
  } finally { fs.rmSync(fx.root, { recursive: true, force: true }) }
})

test("applyReelPrune refuses a file that is not a reel source or has become recent", () => {
  const fx = fixture()
  try {
    const res = applyReelPrune(fx.src, [{ name: "notes.txt" }, { name: "../x.mp4" }, { name: "10000004.mp4" }], { days: 14 })
    assert.equal(res.deleted, 0)
    assert.equal(res.failed.length, 3)
    assert.ok(left(fx).includes("notes.txt") && left(fx).includes("10000004.mp4"))
  } finally { fs.rmSync(fx.root, { recursive: true, force: true }) }
})

// ---- series: one row for a whole series, and the ledger's own folders are not films ----

test("buildGates: a series row passes through once with the produce series fix; films at their own gate stay per film", () => {
  const rows = [
    { id: "mkan-listing-a-v001", gate: "version", since: "2026-12-12T00:00:00Z", days: 2, hours: 48, issue: null },
    { series: "mkan-listing", brand: "mkan", type: "listing", gate: "script", template: "card-v4", films: 7, ids: ["a", "b"], since: "2026-12-11T00:00:00Z", days: 3, hours: 72, issue: null,
      text: "mkan listing series: script not signed for template card-v4 (7 films wait)", fix: "series sign mkan listing --gate script --template card-v4 --by <login>" },
  ]
  const g = buildGates(rows, [{ id: "mkan-listing-a-v001", version: "V001", markets: [] }])
  assert.equal(g.length, 2)
  assert.equal(g[0].series, true)
  assert.equal(g[0].films, 7)
  assert.equal(g[0].text, "mkan listing series: script not signed for template card-v4 (7 films wait)")
  assert.equal(g[0].command, "node .claude/skills/produce/scripts/produce.mjs series sign mkan listing --gate script --template card-v4 --by <login>")
  assert.equal(g[1].id, "mkan-listing-a-v001")
  assert.match(g[1].command, /approve mkan-listing-a-v001 --gate version/)
})

test("_series is not a film: prune does not count it, gates does not list it", () => {
  const fx = fixture()
  try {
    // a _series folder as the ledger keeps it, plus a decoy project.json that would count as a shipped film if it were read
    fs.mkdirSync(path.join(fx.home, "_series"))
    fs.writeFileSync(path.join(fx.home, "_series", "mkan-listing.json"), JSON.stringify({ brand: "mkan", type: "listing", paused: null, templates: {}, publish: {} }))
    fs.writeFileSync(path.join(fx.home, "_series", "project.json"), JSON.stringify({ id: "_series", version: "V001", cdn: { urls: { master: "https://cdn/x.mp4" } } }))
    const r = cli(fx, ["--offline"])
    assert.equal(r.status, 0, r.stderr)
    assert.equal(JSON.parse(r.stdout).masters.films, 0)
    assert.equal(JSON.parse(r.stdout).masters.shipped, 0)
    const g = spawnSync(process.execPath, [SCRIPT, "gates", "--json"], { encoding: "utf8", env: { ...process.env, PRODUCE_HOME: fx.home } })
    assert.equal(g.status, 0, g.stderr)
    assert.deepEqual(JSON.parse(g.stdout).gates, [])
  } finally { fs.rmSync(fx.root, { recursive: true, force: true }) }
})
