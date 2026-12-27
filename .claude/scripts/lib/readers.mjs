// readers.mjs — where each scorecard number comes from. One entry per "<unit>.<result|leading>".
//
// A reader exists only when a local file or an offline command holds exactly the number the card names. It returns
//   { value, asOf, brands? }            a count or an amount
//   { k, n, asOf, brands? }             a ratio: the scorecard prints k/n with its Wilson interval
//   { why }                             the source is missing or does not hold the number
// A reader may also carry `beside(ctx)`: a second, separately dated score printed next to the number, never added to it.
// `max_h` is how old the data may be before it is shown as stale instead of as a value. `source` is what the card
// should say. A reader never uses the network and never writes. WHY names the numbers that cannot be read yet, and why.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const DAY = 24
export const readJson = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"))
  } catch {
    return null
  }
}
const missing = (what) => ({ why: `${what} is missing or unreadable` })
const count = (rows, key) => rows.reduce((o, r) => ((o[key(r)] = (o[key(r)] ?? 0) + 1), o), {})

/** Run a local command; null when it fails, so a broken tool never reads as zero. `ok` lists the exit codes that still carry a report. */
export function runLocal(cmd, args, { cwd, ok = [0] } = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: 60000, maxBuffer: 1 << 24 })
  return ok.includes(r.status) ? r.stdout : null
}
const parse = (text) => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

// ── sales: the hogwarts funnel's metrics file. Only hogwarts writes one, so every number is that brand's. ────────────
const SALES = "hogwarts/scripts/crm/.data/sales-metrics.json"
const sales = (pick) => (c) => {
  const m = readJson(path.join(c.home, SALES))
  if (!m || !Array.isArray(m.stages)) return missing("sales-metrics.json")
  const stage = (id) => m.stages.find((s) => s.id === id)?.count
  const got = pick(m, stage)
  if (got.why) return got
  const bad = [got.value, got.k, got.n].some((x) => x !== undefined && !Number.isFinite(x))
  if (bad) return { why: "sales-metrics.json does not hold this count" }
  return { ...got, asOf: m.asOf, brands: { hogwarts: got.n === undefined ? got.value : `${got.k}/${got.n}` } }
}

// ── tech: the QA signoffs, as qa-snapshot.mjs last saw them ─────────────────────────────────────────────────────────
const QA = ".claude/state/tech/qa.json"
const signedBlocks = (c) => {
  const s = readJson(path.join(c.home, QA))
  if (!Array.isArray(s?.blocks) || !s.blocks.every((b) => b?.repo && b.latest)) return missing("tech/qa.json")
  const signed = s.blocks.filter((b) => b.latest === "signed")
  return { value: signed.length, asOf: s.asOf, brands: count(signed, (b) => b.repo) }
}

// ── founder decisions: the review section of each record ─────────────────────────────────────────────────────────────
const DECISIONS = ".claude/memory/decisions/"
function decisions(c) {
  const dir = path.join(c.root, DECISIONS)
  if (!fs.existsSync(dir)) return null
  return fs.readdirSync(dir).filter((f) => /^\d{4}-.*\.md$/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), "utf8"))
}

const stalled = (c) => {
  const rows = parse(c.run("node", [path.join(c.home, ".claude/skills/produce/scripts/produce.mjs"), "stalled", "--json"]))
  if (!Array.isArray(rows)) return missing("the output of produce stalled")
  return { value: rows.length, asOf: c.now, brands: count(rows, (r) => String(r.id).split("-")[0]) }
}

// rows look like: STALE  hogwarts/add-student  34 stills, 6 videos  (up to 51 commits since …)
const staleMedia = (kind) => (c) => {
  const out = c.run("bash", [path.join(c.home, ".claude/scripts/record.sh"), "stale"])
  if (out === null || !/\d+ stale flow\(s\)/.test(out)) return missing("the output of record.sh stale")
  const brands = {}
  let value = 0
  for (const line of out.split("\n")) {
    const m = /^STALE\s+([^/\s]+)\/\S+\s+(.*?)\s+\(/.exec(line)
    const n = m && new RegExp(`(\\d+) ${kind}s?\\b`).exec(m[2])
    if (!n) continue
    const add = kind === "still" ? Number(n[1]) : 1 // stills are counted one by one, recordings per flow
    value += add
    brands[m[1]] = (brands[m[1]] ?? 0) + add
  }
  return { value, asOf: c.now, brands }
}

const overdueTiers = (c) => {
  const sync = readJson(path.join(c.root, ".claude/engine.json"))?.sync
  if (!sync || !Array.isArray(sync.tiers) || !sync.cadence_days) return { why: "engine.json has no sync section" }
  const day = (s) => Date.parse(`${s}T00:00:00Z`) / 86400000
  let value = 0
  for (const tier of sync.tiers) {
    const every = sync.cadence_days[tier]
    if (!Number.isFinite(every)) continue
    const stamp = sync[tier]
    if (typeof stamp !== "string" || !Number.isFinite(day(stamp)) || day(c.date) - day(stamp) > every) value++
  }
  return { value, asOf: c.now }
}

// ── rnd: the exam trend between the last two saved runs, per layer. Layers are never summed or averaged. ─────────────
const HISTORY = ".claude/state/scorecard-history.jsonl"
function examTrend(c) {
  let runs
  try {
    runs = fs.readFileSync(path.join(c.home, HISTORY), "utf8").trim().split("\n").slice(-2).map(parse)
  } catch {
    return missing("scorecard-history.jsonl")
  }
  const [before, now] = runs
  if (!before?.exam?.layers || !now?.exam?.layers) return { why: "the last two saved runs do not both hold an exam (--save keeps one)" }
  const moved = []
  const apart = []
  for (const [layer, b] of Object.entries(now.exam.layers)) {
    const a = before.exam.layers[layer]
    if (!a) continue
    // a grown bank is no comparison, the same rule as examDrops in scorecard.mjs
    if (a.total !== b.total) apart.push(`${layer} not comparable (${a.total} -> ${b.total} questions)`)
    else moved.push(`${layer} ${b.pass > a.pass ? "+" : ""}${b.pass - a.pass} (${a.pass}/${a.total} -> ${b.pass}/${b.total})`)
  }
  if (!moved.length) return { why: apart.join(", ") || "the two saved runs share no exam layer" }
  return { value: `${[...moved, ...apart].join(", ")}, baseline ${before.exam.baseline} -> ${now.exam.baseline}`, asOf: now.at }
}

// textbook-scores.json, not skill-scores.json: only the textbook bench records a dated assertRate
function textbookBench(c) {
  const b = readJson(path.join(c.root, ".claude/memory/textbook-scores.json"))?.benchmark?.current
  return Number.isFinite(b?.assertRate) && b.date ? `textbook bench ${b.label} assertRate ${(100 * b.assertRate).toFixed(1)}% on ${b.date}` : null
}

const runway = (c) => {
  const r = readJson(path.join(c.root, ".claude/memory/runway.json"))
  const cash = r?.capital?.amount_usd
  const burn = r?.burn?.monthly_usd
  if (!Number.isFinite(cash) || !(burn > 0)) return missing("cash or burn in runway.json")
  return { value: Math.round((10 * cash) / burn) / 10, asOf: r.capital.last_verified }
}

const supportWeek = (pick) => (c) => {
  const s = readJson(path.join(c.home, ".claude/state/support/scorecard.json"))
  const w = Array.isArray(s?.weeks) ? s.weeks.at(-1) : null
  return w ? { ...pick(w), asOf: s.updated } : missing("support/scorecard.json")
}

const S = `~/${SALES}`
const SYNC = ".claude/engine.json (sync, sync.cadence_days)"
const STALLED = "node ~/.claude/skills/produce/scripts/produce.mjs stalled"
const STALE = "bash ~/.claude/scripts/record.sh stale"
const SUPPORT = "~/.claude/state/support/scorecard.json"
const resolved = supportWeek((w) => ({ k: (w.closedAli ?? 0) + (w.closedAliAgent ?? 0), n: w.cases }))

export const READERS = {
  "ceo.result": {
    source: ".claude/memory/north_star.json",
    max_h: 8 * DAY,
    read: (c) => {
      const row = readJson(path.join(c.root, ".claude/memory/north_star.json"))?.weekly_history?.filter((w) => w.measured !== false).at(-1)
      return row && Number.isFinite(row.value) ? { value: row.value, asOf: row.week_of } : missing("a measured week in north_star.json")
    },
  },
  "business.result": { source: ".claude/memory/runway.json", max_h: 45 * DAY, read: runway },
  "business/finance.result": { source: ".claude/memory/runway.json", max_h: 45 * DAY, read: runway },
  "business/vision.result": {
    source: DECISIONS,
    max_h: DAY,
    read: (c) => {
      const all = decisions(c)
      if (!all) return missing("the decisions folder")
      const verdicts = all.map((t) => /^- \*\*Was the decision right[^\n]*?\?(?:\*\*)?\s*(yes|no)\b(?!\/)/im.exec(t)?.[1]?.toLowerCase()).filter(Boolean)
      return { k: verdicts.filter((v) => v === "yes").length, n: verdicts.length, asOf: c.now }
    },
  },
  "business/vision.leading": {
    source: DECISIONS,
    max_h: DAY,
    read: (c) => {
      const all = decisions(c)
      return all ? { k: all.filter((t) => /^\*\*Reviewed-by\*\*:.*\d{4}-\d{2}-\d{2}/m.test(t)).length, n: all.length, asOf: c.now } : missing("the decisions folder")
    },
  },
  "image.leading": { source: STALE, max_h: DAY, read: staleMedia("still") },
  "image/screenshots.leading": { source: STALE, max_h: DAY, read: staleMedia("still") },
  "video.leading": { source: STALLED, max_h: DAY, read: stalled },
  "video/production.leading": { source: STALLED, max_h: DAY, read: stalled },
  "video/capture.leading": { source: STALE, max_h: DAY, read: staleMedia("video") },
  "rnd.leading": { source: SYNC, max_h: DAY, read: overdueTiers },
  "rnd/benchmark.leading": { source: SYNC, max_h: DAY, read: overdueTiers },
  "rnd/benchmark.result": { source: `~/${HISTORY} (exam), .claude/memory/textbook-scores.json (bench)`, max_h: 8 * DAY, read: examTrend, beside: textbookBench },
  // the catalog's own twin gate is the definition of "verified"; the scores file only holds the runs behind it
  "rnd/curriculum.result": {
    source: "~/catalog: pnpm gate sd --json (Sudan books with a verified edition, and how many twins pass)",
    max_h: DAY,
    read: (c) => {
      const dir = path.join(c.home, "catalog")
      // exit 1 is the gate saying some book fails, which is the report itself
      const rows = parse(c.run(path.join(dir, "node_modules/.bin/tsx"), [path.join(dir, "scripts/gate.ts"), "sd", "--json"], { cwd: dir, ok: [0, 1] }))?.reports
      if (!Array.isArray(rows)) return missing("the catalog's gate report")
      const books = rows.filter((r) => r.gates.book)
      return { k: books.filter((r) => r.gates.twin).length, n: books.length, asOf: c.now }
    },
  },
  // collectedSAR is a running total, so it answers "this month" only while it is zero
  "sales.result": { source: S, max_h: DAY, read: sales((m) => (m.cash?.collectedSAR === 0 ? { value: 0 } : { why: "the file holds total SAR collected, not this month's" })) },
  "sales/chat.result": { source: S, max_h: DAY, read: sales((m, stage) => ({ k: stage("qualified") ?? NaN, n: stage("replied") ?? NaN })) },
  "sales/deals.leading": { source: S, max_h: DAY, read: sales((m, stage) => ({ value: (stage("quoted") ?? NaN) - (stage("paid") ?? NaN) })) },
  "support/success.result": { source: S, max_h: DAY, read: sales((m, stage) => ({ value: stage("paid") ?? NaN })) },
  "support.result": { source: SUPPORT, max_h: 8 * DAY, read: resolved },
  "support/desk.result": { source: SUPPORT, max_h: 8 * DAY, read: resolved },
  "tech/quality.leading": { source: `~/${QA} (node ~/kun/.claude/scripts/qa-snapshot.mjs)`, max_h: 2 * DAY, read: signedBlocks },
  "tech/infra.leading": {
    source: "bash ~/.claude/scripts/runs.sh --json (through ~/.claude/state/aware.json)",
    max_h: 3,
    read: (c) => {
      const a = readJson(c.awareFile)
      if (!Array.isArray(a?.jobs?.red) || !Array.isArray(a.products)) return missing("aware.json")
      const ci = a.products.filter((p) => p.ci === "failure")
      return { value: a.jobs.red.length + ci.length, asOf: a.ts }
    },
  },
}

const LEDGER = "accepted work is on GitHub, and this command reads no network: run ledger.mjs scores"
const ONE_MAC = "readiness.json covers this Mac only, not the team's machines"
const WAVES = "numbered waves were retired on 2026-12-12, so the card's number no longer exists"
const DB = "the number is in the production database or behind an API, and this command reads no network"
const OUTSIDE = "films published outside produce are not recorded with it"
export const WHY = {
  "business.leading": LEDGER,
  "business/rhythm.result": LEDGER,
  "business/rhythm.leading": ONE_MAC,
  "business/finance.leading": "no monthly plan or invoice file exists",
  "image.result": "approvals are not recorded in one place",
  "image/graphics.result": "approvals are not recorded in one place",
  "image/graphics.leading": DB,
  "image/screenshots.result": "record.sh counts flows and files, not pages",
  "marketing.result": DB,
  "marketing.leading": DB,
  "marketing/social.result": DB,
  "marketing/social.leading": DB,
  "marketing/content.result": DB,
  "marketing/content.leading": DB,
  "marketing/brand.result": DB,
  "marketing/brand.leading": DB,
  "rnd.result": "no record joins a spec to what shipped",
  "rnd/curriculum.leading": "the file records unsettled pages after adjudication, not pages waiting for it",
  "sales.leading": "the file holds qualified schools in total, not per week",
  "sales/leads.result": "the only shortlist on file is what is left of two retired waves",
  "sales/leads.leading": "needs last week's census to compare with, and only one is kept",
  "sales/outreach.result": WAVES,
  "sales/outreach.leading": WAVES,
  "sales/chat.leading": "no first-response time is recorded",
  "sales/deals.result": "the file holds quoted and collected SAR, not signed",
  "sales/payments.result": "no instalment schedule is recorded, so nothing is due yet",
  "sales/payments.leading": "no instalment schedule is recorded, so nothing is due yet",
  "sales/jobs.result": DB,
  "sales/jobs.leading": DB,
  "support.leading": "the scorecard records open cases, not who they wait for",
  "support/desk.leading": "the scorecard records open cases, not who they wait for",
  "support/success.leading": "onboarding steps are not recorded per school",
  "tech.result": LEDGER,
  "tech.leading": "aware.json records red CI, not failed deploys",
  "tech/web.result": LEDGER,
  "tech/infra.result": "no uptime record is kept",
  "tech/quality.result": "no rule yet says which issues are defects, or which were caught before release",
  "tech/desktop.result": ONE_MAC,
  "tech/desktop.leading": ONE_MAC,
  "video.result": OUTSIDE,
  "video/production.result": OUTSIDE,
  "video/capture.result": "captures are not linked to the film that used them",
}
