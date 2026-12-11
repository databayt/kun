// exam.test.mjs — node --test .claude/scripts/exam.test.mjs
// A throw-away departments folder in os.tmpdir(): two departments, two subs, four formulas, a small bank.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import * as ex from "./exam.mjs"

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "exam.mjs")
const roots = []
const wr = (root, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  fs.writeFileSync(path.join(root, rel), text)
}
const formula = (id, en, ar = []) => `---\n${JSON.stringify({ id, label: { en: id, ar: id }, when: { intent: "x" }, triggers: { en, ar } }, null, 2)}\n---\n\n## Task\nx\n`
const jl = (rows) => rows.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n") + "\n"
const Q = (id, formula, kind, prompt, extra = {}) => ({ id, prompt, lang: "en", formula, dept: null, kind, origin: "test", added: "2026-12-11", ...extra })
const BANK_A = [
  Q("q.alpha.one.r1", "alpha.one", "regression", "please make a widget", { split: "train" }),
  Q("q.alpha.one.p1", "alpha.one", "paraphrase", "build me a thingamajig", { split: "holdout" }),
  Q("q.alpha.one.n1", "alpha.one", "near-miss", "make a gadget", { not: "alpha.two", split: "train" }),
  Q("q.alpha.two.r1", "alpha.two", "regression", "make a gadget now", { split: "train" }),
  Q("q.alpha.three.r1", "alpha.three", "regression", "open the vault", { split: "train" }),
]
const BANK_B = [Q("q.beta.four.r1", "beta.four", "regression", "call the ghost", { split: "holdout" })]
const BANK_S = [{ id: "q.shared.l01", prompt: "which team gets this", lang: "en", formula: null, dept: "alpha", kind: "labelled", split: "train", origin: "test", added: "2026-12-11" }]

// alpha: subs s1 [alpha.one], s2 [alpha.two], a pack-level list [alpha.three]; beta: beta.four has no list (the department itself)
function mini({ alpha = BANK_A, beta = BANK_B, shared = BANK_S } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "exam-mini-"))
  roots.push(root)
  wr(root, ".claude/engine.json", JSON.stringify({ eval: { holdout_pct: 20 } }))
  wr(root, "departments/_shared/exam.json", fs.readFileSync(path.join(path.dirname(CLI), "../../departments/_shared/exam.json"), "utf8"))
  wr(root, "departments/alpha/pack.json", JSON.stringify({ name: "alpha", subs: [{ name: "s1", formulas: ["alpha.one"] }, { name: "s2", formulas: ["alpha.two"] }], formulas: ["alpha.three"] }))
  wr(root, "departments/alpha/formulas/alpha.one.md", formula("alpha.one", ["make a widget"], ["اصنع ودجت"]))
  wr(root, "departments/alpha/formulas/alpha.two.md", formula("alpha.two", ["make a gadget"]))
  wr(root, "departments/alpha/formulas/alpha.three.md", formula("alpha.three", ["open the vault"]))
  wr(root, "departments/beta/pack.json", JSON.stringify({ name: "beta" }))
  wr(root, "departments/beta/formulas/beta.four.md", formula("beta.four", ["call the ghost"]))
  if (alpha) wr(root, "departments/alpha/bank.jsonl", jl(alpha))
  if (beta) wr(root, "departments/beta/bank.jsonl", jl(beta))
  if (shared) wr(root, "departments/_shared/bank.jsonl", jl(shared))
  return root
}
test.after(() => roots.forEach((r) => fs.rmSync(r, { recursive: true, force: true })))
const cli = (root, ...args) => spawnSync("node", [CLI, ...args], { env: { ...process.env, EXAM_ROOT: root }, encoding: "utf8" })

test("home resolution: sub, pack-level list, department", () => {
  const w = ex.loadWorld(mini())
  const h = (id) => [w.formulas.get(id).sub, w.formulas.get(id).via]
  assert.deepEqual(h("alpha.one"), ["s1", "sub"])
  assert.deepEqual(h("alpha.two"), ["s2", "sub"])
  assert.deepEqual(h("alpha.three"), [null, "pack"])
  assert.deepEqual(h("beta.four"), [null, "default"])
})

test("lint passes on a clean mini bank", () => {
  const r = ex.lint(mini())
  assert.deepEqual(r.errors, [])
  assert.equal(r.banks.length, 3)
})

test("lint catches each rule", () => {
  const bad = (rows, re, shared = BANK_S) => {
    const r = ex.lint(mini({ alpha: rows, shared }))
    assert.ok(r.errors.some((e) => re.test(e)), `${re} not in ${JSON.stringify(r.errors)}`)
  }
  const base = Q("q.x", "alpha.one", "regression", "hello there")
  bad(["{not json"], /not valid JSON/)
  bad([base, base], /duplicate id/)
  bad([{ ...base, kind: "weird" }], /unknown kind/)
  bad([{ ...base, lang: "fr" }], /lang must be/)
  bad([{ ...base, formula: "alpha.ghost" }], /does not exist on disk/)
  bad([{ ...base, formula: "beta.four" }], /belongs to beta/)
  bad([], /dept is required/, [{ id: "q.s", prompt: "x y", lang: "en", formula: null, kind: "labelled", origin: "t", added: "2026-12-11" }])
  bad([Q("q.n", "alpha.one", "near-miss", "hello there", { not: "alpha.nope" })], /near-miss: not/)
  bad([Q("q.n", "alpha.one", "near-miss", "hello there", { not: "alpha.one" })], /must differ/)
  bad([Q("q.p", "alpha.one", "paraphrase", "could you make a widget for me")], /trigger phrase "make a widget"/)
  bad([{ ...base, prompt: "call 0791234567 today" }], /7 or more digits/)
  bad([{ ...base, prompt: "write to a.b@example.com" }], /email/)
  bad([{ ...base, prompt: "ask @someone about it" }], /@handle/)
})

test("lint: coverage is reported apart from errors and --strict makes it fail", () => {
  const root = mini()
  const r = ex.lint(root)
  assert.ok(r.coverage.some((c) => c.formula === "alpha.one" && c.en === 1 && c.near === 1))
  assert.equal(cli(root, "lint").status, 0)
  assert.equal(cli(root, "lint", "--strict").status, 1)
})

test("split is deterministic and write-once, and a given split is kept", () => {
  const rows = Array.from({ length: 40 }, (_, i) => Q(`q.alpha.one.p${i}`, "alpha.one", "regression", `please make a widget ${i}`))
  const keep = Q("q.alpha.one.keep", "alpha.one", "regression", "please make a widget keep", { split: "holdout" })
  const a = mini({ alpha: [...rows, keep] })
  const b = mini({ alpha: [...rows, keep] })
  ex.assignSplits(a)
  ex.assignSplits(b)
  const read = (root) => Object.fromEntries(ex.loadBanks(root).questions.map((q) => [q.id, q.split]))
  assert.deepEqual(read(a), read(b))
  assert.equal(read(a)["q.alpha.one.keep"], "holdout")
  const n = Object.values(read(a)).filter((s) => s === "holdout").length
  assert.ok(n >= 3 && n <= 20, `holdout count ${n}`)
  const ledger = ex.readLedger(a)
  assert.equal(ledger["q.alpha.one.keep"], "holdout")
  assert.deepEqual(Object.keys(ledger), [...Object.keys(ledger)].sort())
  // write-once: a second run changes nothing
  const before = fs.readFileSync(path.join(a, "departments/alpha/bank.jsonl"), "utf8")
  ex.assignSplits(a)
  assert.equal(fs.readFileSync(path.join(a, "departments/alpha/bank.jsonl"), "utf8"), before)
  // key order: split sits before origin
  assert.ok(Object.keys(JSON.parse(before.split("\n")[0])).join() === "id,prompt,lang,formula,dept,kind,split,origin,added")
  // a bank that disagrees with the ledger fails lint
  const flip = before.replace('"split":"holdout"', '"split":"train"').replace('"split":"train"', '"split":"holdout"')
  const id0 = JSON.parse(before.split("\n")[0])
  const lines = before.split("\n")
  lines[0] = JSON.stringify({ ...id0, split: id0.split === "train" ? "holdout" : "train" })
  fs.writeFileSync(path.join(a, "departments/alpha/bank.jsonl"), lines.join("\n"))
  assert.ok(ex.lint(a).errors.some((e) => /split changed/.test(e)))
  assert.ok(ex.assignSplits(a).conflicts.length === 1)
  assert.ok(flip.length > 0)
})

test("control reports a collision and never counts a state-free miss as a pass", async () => {
  const root = mini()
  wr(root, "departments/alpha/formulas/alpha.dup.md", formula("alpha.dup", ["make a widget"]))
  const r = await ex.control(root)
  assert.ok(r.collisions.some((c) => c.phrase === "make a widget" && c.expected === "alpha.one" && c.got === "alpha.dup"))
  assert.equal(r.phrases - r.pass, r.collisions.length)
})

test("run, grade and tree on the mini bank give the known tree", async () => {
  const root = mini()
  const ran = await ex.runExam(root)
  assert.equal(ran.meta.router, "station.match")
  assert.equal(ran.meta.ran, 6)
  const by = Object.fromEntries(ran.results.map((r) => [r.id, r]))
  assert.equal(by["q.alpha.one.r1"].pass, true)
  assert.equal(by["q.alpha.one.p1"].pass, false)
  assert.equal(by["q.alpha.one.n1"].got, "alpha.two")
  assert.equal(by["q.alpha.one.n1"].wrong_fire, true)
  assert.equal(ran.results.some((r) => r.id === "q.shared.l01"), false)
  // another runner's results: a board result passes when the answer is among the first three
  const file = path.join(root, "board.json")
  fs.writeFileSync(file, JSON.stringify({ results: [{ id: "q.alpha.one.r1", layer: "board", expected: "alpha.one", got: ["x", "y", "alpha.one", "z"], pass: false }] }))
  const merged = ex.mergeResults(ran.results, ex.readResultFiles([file]))
  assert.equal(merged.find((r) => r.layer === "board").pass, true)
  const { tree } = ex.buildTree(root, merged)
  assert.equal(tree.questions, 7)
  assert.deepEqual(tree.layers.match.split, { train: { pass: 3, total: 4 }, holdout: { pass: 1, total: 2 } })
  assert.equal(tree.layers.board.split.train.pass, 1)
  const names = (n) => n.children.map((c) => `${c.level}:${c.name}`)
  assert.deepEqual(names(tree), ["department:alpha", "department:beta"])
  const alpha = tree.children[0]
  assert.deepEqual(names(alpha), ["sub:s1", "sub:s2", "formula:alpha.three"])
  assert.equal(alpha.questions, 5)
  const one = alpha.children[0].children[0]
  assert.equal(one.name, "alpha.one")
  assert.deepEqual(one.layers.match.split, { train: { pass: 1, total: 2 }, holdout: { pass: 0, total: 1 } })
  assert.equal(one.layers.match.wrong_fires, 1)
  assert.deepEqual(one.layers.match.kind["near-miss"], { pass: 0, total: 1 })
  // the CLI: `run --json` output is accepted by `grade` unchanged
  const out = cli(root, "run", "--json")
  const runFile = path.join(root, "run.json")
  fs.writeFileSync(runFile, out.stdout)
  const g = JSON.parse(cli(root, "grade", "--results", runFile, "--json").stdout)
  assert.equal(g.results, 6)
  assert.equal(g.layers.match.split.train.total, 4)
  assert.match(cli(root, "tree").stdout, /formula\s+alpha.one\s+q=3/)
})

test("sampling is repeatable and keeps the split in proportion", () => {
  const qs = Array.from({ length: 30 }, (_, i) => ({ id: `q${i}`, split: i % 5 === 0 ? "holdout" : "train" }))
  const a = ex.sample(qs, 10, 7)
  const b = ex.sample([...qs].reverse(), 10, 7)
  assert.deepEqual(a.map((q) => q.id).sort(), b.map((q) => q.id).sort())
  assert.equal(a.length, 10)
  assert.equal(a.filter((q) => q.split === "holdout").length, 2)
  assert.notDeepEqual(a.map((q) => q.id).sort(), ex.sample(qs, 10, 8).map((q) => q.id).sort())
  assert.equal(ex.sample(qs, "all", 7).length, 30)
})

test("gate: yes with five held-out passes and no wrong fire, no otherwise", async () => {
  const hold = Array.from({ length: 5 }, (_, i) => Q(`q.alpha.one.h${i}`, "alpha.one", "regression", `please make a widget ${i}`, { split: "holdout" }))
  const nm = Q("q.alpha.one.n1", "alpha.one", "near-miss", "build me a thingamajig", { not: "alpha.two", split: "train" })
  const yes = mini({ alpha: [...hold, nm] })
  const g = ex.gateOf(yes, "alpha.one", (await ex.runExam(yes)).results)
  assert.equal(g.ok, true, JSON.stringify(g))
  const wrong = mini({ alpha: [...hold, { ...nm, prompt: "make a gadget" }] })
  const gw = ex.gateOf(wrong, "alpha.one", (await ex.runExam(wrong)).results)
  assert.equal(gw.ok, false)
  assert.equal(gw.near_miss_wrong, 1)
  const few = mini({ alpha: [...hold.slice(0, 4), nm] })
  assert.equal(ex.gateOf(few, "alpha.one", (await ex.runExam(few)).results).ok, false)
  assert.equal(cli(yes, "gate", "alpha.one").status, 0)
  assert.equal(cli(few, "gate", "alpha.one").status, 1)
})

test("tree --save then --compare exits 1 when a holdout pass count drops", () => {
  const root = mini()
  assert.equal(cli(root, "tree", "--save", "base").status, 0)
  const saved = JSON.parse(fs.readFileSync(path.join(root, ".claude/memory/unit-scores.json"), "utf8")).baselines.base
  assert.equal(saved.router, "station.match")
  assert.ok(saved.units["company/alpha"])
  assert.equal(cli(root, "tree", "--compare", "base").status, 0)
  // break the held-out regression in beta: the router no longer matches it
  const f = path.join(root, "departments/beta/bank.jsonl")
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("call the ghost", "ring the phantom"))
  const r = cli(root, "tree", "--compare", "base")
  assert.equal(r.status, 1)
  assert.match(r.stdout, /holdout drop/)
})

test("import-labelled: public text, ids, splits and the ledger", () => {
  const root = mini({ alpha: null, beta: null, shared: null })
  const f = path.join(root, "fixture.json")
  fs.writeFileSync(f, JSON.stringify({ labelled: [{ text: "follow up with Al-Ibda about the unpaid invoice", dept: "alpha" }, { text: "كيف حالك", dept: null }], holdout: [{ text: "ship it", dept: "alpha" }] }))
  assert.equal(ex.importLabelled(root, f).added, 3)
  assert.equal(ex.importLabelled(root, f).added, 0)
  const qs = ex.loadBanks(root).questions
  assert.deepEqual(qs.map((q) => [q.id, q.split, q.lang]), [["q.shared.l01", "train", "en"], ["q.shared.l02", "train", "ar"], ["q.shared.h01", "holdout", "en"]])
  assert.equal(qs[0].prompt, "follow up with the school about the unpaid invoice")
  assert.equal(qs[1].dept, null)
  assert.equal(ex.readLedger(root)["q.shared.h01"], "holdout")
  assert.deepEqual(ex.lint(root).errors, [])
})

test("the sentence reader: a train question is asked leave-one-out, a holdout one is never in the index, --no-reader is phrase-only", async () => {
  const bank = [
    Q("q.alpha.one.s1", "alpha.one", "paraphrase", "reticulate splines gizmo", { split: "train" }),
    Q("q.alpha.one.h1", "alpha.one", "paraphrase", "wibble wobble quuxify", { split: "holdout" }),
    Q("q.alpha.one.h2", "alpha.one", "paraphrase", "wibble wobble quuxify twice", { split: "train" }),
  ]
  const root = mini({ alpha: bank })
  const st = await ex.stationFor(root)
  const fx = fs.mkdtempSync(path.join(os.tmpdir(), "exam-fx2-"))
  roots.push(fx)
  const ctx = { fixtures: fx, today: new Date("2026-12-11T12:00:00") }
  // the index holds s1: its own words reach alpha.one, by the sentence, under the cap
  const m = st.match(ctx, "alpha", "reticulate splines gizmo", undefined, null)
  assert.deepEqual([m.id, m.by], ["alpha.one", "sentence"])
  assert.ok(m.confidence <= 0.59 && m.confidence >= 0.3)
  // leave-one-out: asked with its own id, nothing is left to read
  assert.equal(st.match({ ...ctx, without: "q.alpha.one.s1" }, "alpha", "reticulate splines gizmo", undefined, null).id, null)
  // the holdout line is not in the index: with h2 left out, h1's own words reach nothing
  assert.equal(st.match({ ...ctx, without: "q.alpha.one.h2" }, "alpha", "wibble wobble quuxify", undefined, null).id, null)
  assert.equal(st.match(ctx, "alpha", "wibble wobble quuxify", undefined, null).id, "alpha.one", "h2, a train line, is read")
  // runExam passes each train question's own id
  const r = await ex.runExam(root, { dept: "alpha" })
  const by = Object.fromEntries(r.results.map((x) => [x.id, x]))
  assert.equal(by["q.alpha.one.s1"].got, null)
  assert.equal(by["q.alpha.one.s1"].split, "train")
  assert.equal(by["q.alpha.one.h1"].split, "holdout")
  assert.equal(by["q.alpha.one.h2"].got, null)
  // --no-reader is phrase-only (STATION_READER=0), in process and on the command line
  process.env.STATION_READER = "0"
  try {
    assert.equal(st.match(ctx, "alpha", "reticulate splines gizmo", undefined, null).id, null)
  } finally {
    delete process.env.STATION_READER
  }
  const off = await ex.runExam(root, { dept: "alpha", reader: false })
  assert.equal(ex.summarize(off.results).by.sentence, 0)
  const out = cli(root, "run", "--no-reader", "--dept", "alpha").stdout
  assert.ok(out.includes("phrase only") && out.includes("answers from:"), out)
  assert.ok(cli(root, "run", "--dept", "alpha").stdout.includes("phrase + sentence reader"))
})
