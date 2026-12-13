#!/usr/bin/env node
// video-network.mjs — the video line as one graph (databayt/kun#441).
//
// Company → repo → brand → lane (film type, grouped by purpose) → 14 stages → tool rungs,
// built from the files that already own each piece; nothing is copied by hand:
//   departments/video/types.json    repos, brands, types (lanes) and their purpose + recipe
//   departments/video/stages.json   the 14 stages, their pieces (the ladder) and the tools
//   content/media/brand-kit.json    the company's business models and each brand's identity status
//
// A route is what a film of one lane does at each stage: skipped, or the cheapest free rung the
// lane's recipe allows (paid rungs are shown, never chosen). The docs page draws it as a bus; the
// Kun app adds live light on top (machine#191). Zero tokens, no network.
//
//   node .claude/scripts/video-network.mjs --json     the graph on stdout
//   node .claude/scripts/video-network.mjs --write    write src/components/docs/video-network.data.json
//   node .claude/scripts/video-network.mjs --check    exit 1 when that file is stale or an edge dangles
//   node .claude/scripts/video-network.mjs --test     offline self-test

import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const DATA = join(ROOT, "src/components/docs/video-network.data.json")
const read = (rel) => JSON.parse(readFileSync(join(ROOT, rel), "utf8"))
const keys = (o) => Object.keys(o ?? {}).filter((k) => !k.startsWith("$"))

// Off the line on purpose (rule video.md): drawn dark so nobody wonders why they are unused.
const OFF_LINE = [
  { id: "remotion", label: "Remotion", why: "Off the line: a databayt film is never made with Remotion (rule video.md)." },
  { id: "saas-promo-video", label: "saas-promo-video", why: "Off the line: the generic promo skill is not used for a databayt film (rule video.md)." },
]

// Where the line's knowledge comes from: research, brief and script read it before anything renders.
const KNOWLEDGE = [
  { id: "memory", label: { en: "Company memory", ar: "ذاكرة الشركة" }, path: ".claude/memory" },
  { id: "docs", label: { en: "Docs", ar: "الوثائق" }, path: "content/docs" },
  { id: "codebase", label: { en: "The product's code", ar: "كود المنتج" }, path: "~/<repo>" },
  { id: "media", label: { en: "Media library", ar: "مكتبة الوسائط" }, path: "~/media/<repo>" },
]
const KNOWLEDGE_FEEDS = ["research", "brief", "script", "assets"]

export function routeOf(lane, stages, tools) {
  const skip = new Set(lane.recipe?.skip ?? [])
  const allow = lane.recipe?.tools ? new Set(lane.recipe.tools) : null
  return stages.map((s) => {
    if (skip.has(s.key)) return { stage: s.key, skipped: true, tool: null, rungs: [] }
    const rungs = [...new Set([...Object.values(s.pieces ?? {}).flat(), s.tool].filter(Boolean))]
    const free = rungs.filter((r) => tools[r] && !tools[r].paid)
    const pick = free.find((r) => !allow || allow.has(r)) ?? free[0] ?? s.tool
    return { stage: s.key, skipped: false, tool: pick, rungs, gate: s.gate ?? null }
  })
}

export function build({ types, stages, kit }) {
  const toolMap = stages.tools ?? {}
  const stageList = stages.stages ?? []
  const brandsKit = kit.brands ?? {}
  const prod = kit.production ?? {}
  const company = {
    id: "databayt",
    label: { en: "databayt", ar: "داتابايت" },
    models: brandsKit.databayt?.models ?? [],
    knowledge: KNOWLEDGE,
  }
  const purposes = keys(types.purposes).map((id) => ({ id, ...types.purposes[id] }))
  const repos = keys(types.repos).map((id) => ({ id, brand: types.repos[id] }))
  const brands = keys(types.brands).map((id) => ({
    id,
    label: { en: brandsKit[id]?.mediaName ?? id, ar: brandsKit[id]?.inAppName?.ar ?? brandsKit[id]?.mediaName ?? id },
    ready: prod[id] ? prod[id].status !== "draft" : false,
    lanes: types.brands[id],
  }))
  const lanes = keys(types.types).map((id) => {
    const t = types.types[id]
    return { id, label: t.label, purpose: t.purpose, hint: t.hint, defaults: t.defaults ?? {}, gates: t.recipe?.gates ?? [], skip: t.recipe?.skip ?? [] }
  })
  const stageNodes = stageList.map((s) => ({ key: s.key, n: s.n, group: s.group, label: s.label, gate: s.gate ?? null, tool: s.tool, lane: s.lane, ask: s.ask, pieces: s.pieces ?? null, knowledge: KNOWLEDGE_FEEDS.includes(s.key) }))
  const toolNodes = [
    ...keys(toolMap).map((id) => {
      const t = toolMap[id]
      return { id, label: t.label, kind: t.kind, skill: t.skill ?? null, order: t.order ?? null, lane: t.lane, paid: !!t.paid, price: t.price ?? null, state: t.paid ? "paid" : "free" }
    }),
    ...OFF_LINE.map((o) => ({ id: o.id, label: o.label, kind: "off", skill: null, order: null, lane: null, paid: false, price: null, state: "off", why: o.why })),
  ]
  const routes = {}
  for (const b of brands) for (const l of b.lanes) {
    const lane = types.types[l]
    if (lane) routes[`${b.id}/${l}`] = routeOf(lane, stageList, toolMap)
  }
  const edges = []
  for (const r of repos) edges.push({ from: `repo:${r.id}`, to: `brand:${r.brand}`, kind: "road" })
  for (const b of brands) for (const l of b.lanes) edges.push({ from: `brand:${b.id}`, to: `lane:${l}`, kind: "road" })
  for (let i = 0; i + 1 < stageList.length; i++) edges.push({ from: `stage:${stageList[i].key}`, to: `stage:${stageList[i + 1].key}`, kind: "line" })
  for (const s of stageNodes) {
    const rungs = [...new Set([...Object.values(s.pieces ?? {}).flat(), s.tool])]
    for (const t of rungs) edges.push({ from: `stage:${s.key}`, to: `tool:${t}`, kind: "rung" })
  }
  return { $comment: "GENERATED by .claude/scripts/video-network.mjs --write; edit types.json, stages.json or brand-kit.json, never this file.", company, purposes, repos, brands, lanes, stages: stageNodes, tools: toolNodes, routes, edges }
}

export function dangling(g) {
  const ids = new Set([
    ...g.repos.map((r) => `repo:${r.id}`),
    ...g.brands.map((b) => `brand:${b.id}`),
    ...g.lanes.map((l) => `lane:${l.id}`),
    ...g.stages.map((s) => `stage:${s.key}`),
    ...g.tools.map((t) => `tool:${t.id}`),
  ])
  const out = []
  for (const e of g.edges) for (const end of [e.from, e.to]) if (!ids.has(end)) out.push(`${e.from} → ${e.to}: ${end} is not a node`)
  const purposeIds = new Set(g.purposes.map((p) => p.id))
  for (const l of g.lanes) if (!purposeIds.has(l.purpose)) out.push(`lane ${l.id}: purpose "${l.purpose}" is not a purpose`)
  for (const [k, r] of Object.entries(g.routes)) for (const step of r) if (step.tool && !ids.has(`tool:${step.tool}`)) out.push(`route ${k}: ${step.stage} picks unknown tool ${step.tool}`)
  return out
}

const load = () => build({ types: read("departments/video/types.json"), stages: read("departments/video/stages.json"), kit: read("content/media/brand-kit.json") })
const text = (g) => JSON.stringify(g, null, 2) + "\n"

function selfTest() {
  const tools = { a: { label: "a" }, b: { label: "b", paid: true }, c: { label: "c" } }
  const stages = [{ key: "one", tool: "a", pieces: { x: ["b", "c"] } }, { key: "two", tool: "a" }]
  const r = routeOf({ recipe: { skip: ["two"], tools: ["c"] } }, stages, tools)
  const ok = r[0].tool === "c" && r[0].rungs.join() === "b,c,a" && r[1].skipped === true
  const r2 = routeOf({}, stages, tools)
  const ok2 = r2[0].tool === "c" && r2[1].tool === "a"
  const g = build({ types: { purposes: { p: { en: "P", ar: "P" } }, repos: { r: "br" }, brands: { br: ["l"] }, types: { l: { label: { en: "L", ar: "L" }, purpose: "p" } } }, stages: { stages, tools }, kit: {} })
  const ok3 = dangling(g).length === 0 && g.routes["br/l"].length === 2
  if (!(ok && ok2 && ok3)) { console.error("video-network self-test FAILED", { r, r2, d: dangling(g) }); process.exit(1) }
  console.log("video-network self-test ok")
}

const arg = process.argv[2]
if (arg === "--test") selfTest()
else if (arg === "--write" || arg === "--check" || arg === "--json") {
  const g = load()
  const bad = dangling(g)
  if (bad.length) { console.error(bad.join("\n")); process.exit(1) }
  if (arg === "--json") process.stdout.write(text(g))
  else if (arg === "--write") { writeFileSync(DATA, text(g)); console.log(`wrote ${DATA}: ${g.lanes.length} lanes, ${g.stages.length} stages, ${g.tools.length} tools, ${Object.keys(g.routes).length} routes`) }
  else {
    const stale = !existsSync(DATA) || readFileSync(DATA, "utf8") !== text(g)
    if (stale) { console.error("video-network.data.json is stale: run node .claude/scripts/video-network.mjs --write"); process.exit(1) }
    console.log("video-network ok")
  }
} else {
  console.error("usage: video-network.mjs --json | --write | --check | --test")
  process.exit(2)
}
