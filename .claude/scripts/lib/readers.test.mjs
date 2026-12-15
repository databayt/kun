import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"
import { compare, metricOf, snapshot } from "../scorecard.mjs"
import { READERS, WHY } from "./readers.mjs"

const REPO = path.resolve(import.meta.dirname, "../../..")
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "readers-"))
after(() => fs.rmSync(tmp, { recursive: true, force: true }))
const NOW = "2026-12-15T12:00:00.000Z"
const put = (rel, body) => {
  const p = path.join(tmp, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, typeof body === "string" ? body : JSON.stringify(body))
}
const ctx = (run = () => null) => ({ root: tmp, home: tmp, awareFile: path.join(tmp, "aware.json"), date: NOW.slice(0, 10), now: NOW, run })
const card = { metric: { result: "r", leading: "l" } }
const read = (key, run) => {
  const [unit, which] = key.split(".")
  return metricOf(card, which, unit, ctx(run))
}

test("every reader and every reason belongs to a real unit, and no number has both", () => {
  const units = new Set()
  for (const d of fs.readdirSync(path.join(REPO, "departments"))) {
    const file = path.join(REPO, "departments", d, "pack.json")
    if (!fs.existsSync(file)) continue
    const pack = JSON.parse(fs.readFileSync(file, "utf8"))
    units.add(pack.name)
    for (const s of pack.subs ?? []) units.add(`${pack.name}/${s.name}`)
  }
  for (const key of [...Object.keys(READERS), ...Object.keys(WHY)]) assert.ok(units.has(key.replace(/\.(result|leading)$/, "")), key)
  assert.deepEqual(Object.keys(READERS).filter((k) => k in WHY), [])
})
test("with every source missing, every reader says unmeasured: never a zero", () => {
  for (const key of Object.keys(READERS)) {
    const m = read(key)
    assert.equal(m.status, "unmeasured", key)
    assert.equal(m.value, null, key)
    assert.ok(m.why, key)
  }
})

const stages = (o) => Object.entries(o).map(([id, count]) => ({ id, count }))
const sales = (extra = {}) => put("hogwarts/scripts/crm/.data/sales-metrics.json", { asOf: NOW, stages: stages({ replied: 3, qualified: 2, quoted: 4, paid: 1 }), cash: { collectedSAR: 0 }, line: { steps: [{ id: "shortlist", count: 18 }] }, ...extra })
test("sales: counts, a ratio with its interval, and the brand", () => {
  sales()
  const chat = read("sales/chat.result")
  assert.deepEqual([chat.k, chat.n, chat.lo, chat.hi], [2, 3, 0.208, 0.939])
  assert.deepEqual(chat.brands, { hogwarts: "2/3" })
  assert.equal(read("sales/deals.leading").value, 3)
  assert.equal(read("sales/leads.result").value, 18)
  assert.equal(read("support/success.result").value, 1)
})
test("sales: zero collected is zero this month; a running total above zero is not a monthly number", () => {
  sales()
  assert.equal(read("sales.result").value, 0)
  sales({ cash: { collectedSAR: 3000 } })
  assert.equal(read("sales.result").status, "unmeasured")
})
test("sales: no replies is unmeasured, a missing stage is unmeasured, old data is stale", () => {
  sales({ stages: stages({ replied: 0, qualified: 0 }) })
  assert.match(read("sales/chat.result").why, /0 cases/)
  sales({ stages: [] })
  assert.equal(read("support/success.result").status, "unmeasured")
  sales({ asOf: "2026-12-13T00:00:00Z" })
  const old = read("sales/leads.result")
  assert.deepEqual([old.status, old.value, old.last.value], ["stale", null, 18])
})
test("support: an old scorecard is stale even when it counts no cases", () => {
  const file = ".claude/state/support/scorecard.json"
  put(file, { updated: "2026-12-02T00:00:00Z", weeks: [{ cases: 0, closedAli: 0 }] })
  assert.equal(read("support.result").status, "stale")
  put(file, { updated: NOW, weeks: [{ cases: 4, closedAli: 2, closedAliAgent: 1 }] })
  assert.deepEqual([read("support.result").k, read("support.result").n], [3, 4])
})
test("runway is dated by when the cash was last verified", () => {
  const file = ".claude/memory/runway.json"
  put(file, { capital: { amount_usd: 900, last_verified: "2026-04-02" }, burn: { monthly_usd: 100 } })
  assert.equal(read("business.result").status, "stale")
  put(file, { capital: { amount_usd: 900, last_verified: "2026-12-01" }, burn: { monthly_usd: 100 } })
  assert.equal(read("business.result").value, 9)
})
test("north star uses the last measured week, not a carried one", () => {
  put(".claude/memory/north_star.json", { weekly_history: [{ week_of: "2026-12-13", value: 1 }, { week_of: "2026-12-14", value: 5, measured: false }] })
  assert.equal(read("ceo.result").value, 1)
})
test("decisions: an empty template is not a verdict", () => {
  const d = ".claude/memory/decisions/"
  put(`${d}2026-01-01-a.md`, "**Reviewed-by**: 2026-02-01\n- **Was the decision right** (independent of outcome)? Yes on the channel, no on the mechanism\n")
  put(`${d}2026-01-02-b.md`, "**Reviewed-by**: ongoing\n- **Was the decision right** (independent of outcome)? No\n")
  put(`${d}2026-01-03-c.md`, "**Reviewed-by**: 2026-03-01\n- **Was the decision right** (independent of outcome)? (yes/no)\n- **Lesson**: no\n")
  put(`${d}2026-01-04-d.md`, "- **Was the decision right** (independent of outcome)?\n- **Lesson**: yes\n")
  const held = read("business/vision.result")
  assert.deepEqual([held.k, held.n], [1, 2])
  const dated = read("business/vision.leading")
  assert.deepEqual([dated.k, dated.n], [2, 4])
})
test("stale media: stills are added up, recordings count per flow, both split by product", () => {
  const out = "STALE  hogwarts/a  34 stills, 6 videos  (up to 5 commits since x)\nSTALE  mkan/b  1 video  (up to 1 commits since y)\nSTALE  hogwarts/c  1 still  (up to 1 commits since y)\n\n3 stale flow(s) · 42 stale / 1 fresh / 0 unknown of 43 assets\n"
  assert.deepEqual(read("image.leading", () => out).brands, { hogwarts: 35 })
  const videos = read("video/capture.leading", () => out)
  assert.deepEqual([videos.value, videos.brands], [2, { hogwarts: 1, mkan: 1 }])
  assert.equal(read("image.leading", () => "\n0 stale flow(s) · 0 stale\n").value, 0)
})
test("films, textbooks, sync tiers and red jobs", () => {
  assert.deepEqual(read("video.leading", () => '[{"id":"mkan-x-v001"},{"id":"mkan-y-v001"}]').brands, { mkan: 2 })
  const gate = { reports: [{ gates: { book: true, twin: true } }, { gates: { book: true, twin: false } }, { gates: { book: false, twin: false } }] }
  assert.deepEqual([read("rnd/curriculum.result", () => JSON.stringify(gate)).k, read("rnd/curriculum.result", () => JSON.stringify(gate)).n], [1, 2])
  put(".claude/engine.json", { sync: { tiers: ["a", "b", "c"], a: "2026-12-14", b: "2026-12-01", c: null, cadence_days: { a: 7, b: 7, c: 7 } } })
  assert.equal(read("rnd.leading").value, 2)
  put("aware.json", { ts: "2026-12-15T11:00:00Z", jobs: { red: [{ job: "x" }] }, products: [{ ci: "failure" }, { ci: "running" }, { ci: "none" }] })
  assert.equal(read("tech/infra.leading").value, 2)
})
test("compare names what moved since the saved run", () => {
  const r = (value, measured) => ({ coverage: { measured, total: 84 }, totals: { green: 1, red: 0 }, units: [{ id: "a", metric: { result: { status: "measured", value }, leading: { status: "stale", value: null } } }] })
  const text = compare(snapshot(r(5, 3), NOW), snapshot(r(4, 2), NOW))
  assert.match(text, /measured 2 -> 3 of 84/)
  assert.match(text, /a\.result: 4 -> 5/)
  assert.match(compare(snapshot(r(5, 3), NOW), null), /no saved run/)
})
