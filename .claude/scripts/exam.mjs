#!/usr/bin/env node
// exam.mjs — the unit exam: does the right prompt formula win for the words a person types? Zero tokens, zero network.
//
//   node .claude/scripts/exam.mjs import-labelled <file>    one-time: machine's labelled.fixture.json -> departments/_shared/bank.jsonl
//   node .claude/scripts/exam.mjs lint [--strict] [--json]  every bank: schema errors (exit 1), then coverage lines (--strict: exit 1 too)
//   node .claude/scripts/exam.mjs split                     give each question without a split one (salted hash), write-once ledger
//   node .claude/scripts/exam.mjs control [--dept d]        positive control: each formula's own triggers through station match
//   node .claude/scripts/exam.mjs run [--dept d] [--json] [--no-reader]   the `match` layer for every question (state-driven formulas are skipped);
//        a train question is asked leave-one-out (the sentence reader never sees its own line); --no-reader = phrase-only (STATION_READER=0)
//   node .claude/scripts/exam.mjs stay [--dept d] [--json]  which-department questions typed in their own department: station match may send none elsewhere
//   node .claude/scripts/exam.mjs grade --results <file>…   merge results from another runner (layer department | board); run output is accepted as is
//   node .claude/scripts/exam.mjs tree [--dept d] [--results <file>…] [--save <name>] [--compare <name>] [--json]
//        company > department > sub > formula, pass/total per layer, split by split and by kind, never one number;
//        --save stores it in .claude/memory/unit-scores.json (baselines.<name>); --compare exits 1 when a holdout pass count dropped
//        after --save, run words.mjs: the docs pages print the newest baseline
//   node .claude/scripts/exam.mjs gate <formula-id>         may it run unattended? exit 0 yes, 1 no
//   node .claude/scripts/exam.mjs gate --all --json         the same answer for every formula with questions, from one run of the exam
//
// The spec is departments/_shared/unit.md ("The exam"); the blueprint is departments/_shared/exam.json.
// The router under test is station.mjs `match`, the same call the Kun app makes. `board` adds its typed-text signal
// in the app and `department` is a Rust reader in another repo, so those two layers arrive through --results.
// EXAM_ROOT=<dir> moves the repo root (tests). Node built-ins only.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import crypto from "node:crypto"
import { spawnSync } from "node:child_process"
import { fileURLToPath, pathToFileURL } from "node:url"
import { hasPhrase, parseFormula } from "./station.mjs"

const SELF = fileURLToPath(import.meta.url)
const REPO = path.resolve(path.dirname(SELF), "../..")
export const KINDS = ["paraphrase", "near-miss", "labelled", "ledger", "regression"]
export const LANGS = ["ar", "en"]
export const SPLITS = ["train", "holdout"]
export const LAYERS = ["department", "match", "board"]
const DEFAULT_BLUEPRINT = {
  version: 1,
  salt: "kun-exam-2026-12-11",
  seed: 20261211,
  levels: { formula: { own: "all" }, sub: { per_formula: "all", near_miss: "all" }, department: { per_sub: "all", own: "all" }, company: { per_department: 12, shared: "all" } },
  gate: { near_miss_wrong: 0, holdout_pass: 5, holdout_min: 5 },
}
const NEED = { en: 3, ar: 3, near: 2 }

// ---- small helpers ----------------------------------------------------------------------------
const readText = (p) => {
  try {
    return fs.readFileSync(p, "utf8")
  } catch {
    return null
  }
}
const readJson = (p) => {
  const t = readText(p)
  if (t == null) return null
  try {
    return JSON.parse(t)
  } catch {
    return null
  }
}
const asList = (v) => (Array.isArray(v) ? v : [])
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex")
const sortedObj = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]))
const isNum = (v) => v === "all" || (Number.isInteger(v) && v >= 0)
const hasArabic = (s) => /[؀-ۿݐ-ݿ]/.test(s)
export const paths = (root) => ({
  depts: path.join(root, "departments"),
  shared: path.join(root, "departments", "_shared"),
  ledger: path.join(root, "departments", "_shared", "split.ledger.json"),
  blueprint: path.join(root, "departments", "_shared", "exam.json"),
  engine: path.join(root, ".claude", "engine.json"),
  scores: path.join(root, ".claude", "memory", "unit-scores.json"),
})
const relOf = (root, f) => path.relative(root, f).split(path.sep).join("/")

// ---- blueprint --------------------------------------------------------------------------------
export function readBlueprint(root) {
  const b = readJson(paths(root).blueprint) ?? {}
  const lv = b.levels ?? {}
  return {
    version: b.version ?? DEFAULT_BLUEPRINT.version,
    salt: typeof b.salt === "string" ? b.salt : DEFAULT_BLUEPRINT.salt,
    seed: b.seed ?? DEFAULT_BLUEPRINT.seed,
    levels: Object.fromEntries(Object.keys(DEFAULT_BLUEPRINT.levels).map((k) => [k, { ...DEFAULT_BLUEPRINT.levels[k], ...(lv[k] ?? {}) }])),
    gate: { ...DEFAULT_BLUEPRINT.gate, ...(b.gate ?? {}) },
  }
}
export function lintBlueprint(root) {
  const errs = []
  const b = readJson(paths(root).blueprint)
  if (!b) return ["exam.json: missing or not JSON"]
  if (typeof b.salt !== "string" || !b.salt) errs.push("exam.json: salt must be a non-empty string")
  if (!Number.isInteger(b.seed)) errs.push("exam.json: seed must be an integer")
  for (const [lvl, def] of Object.entries(DEFAULT_BLUEPRINT.levels))
    for (const k of Object.keys(def)) if (!isNum(b.levels?.[lvl]?.[k])) errs.push(`exam.json: levels.${lvl}.${k} must be an integer or "all"`)
  for (const k of Object.keys(DEFAULT_BLUEPRINT.gate)) if (!Number.isInteger(b.gate?.[k])) errs.push(`exam.json: gate.${k} must be an integer`)
  return errs
}
export const holdoutPct = (root) => {
  const n = readJson(paths(root).engine)?.eval?.holdout_pct
  return Number.isFinite(n) ? n : 20
}

// ---- the world: departments, formulas, homes -------------------------------------------------
// The home of a formula: the sub whose pack list names it; else the pack-level list; else the department.
export function homeOf(pack, id) {
  for (const s of asList(pack?.subs)) if (asList(s.formulas).includes(id)) return { level: "sub", sub: s.name, via: "sub" }
  if (asList(pack?.formulas).includes(id)) return { level: "department", sub: null, via: "pack" }
  return { level: "department", sub: null, via: "default" }
}
export function loadWorld(root) {
  const dir = paths(root).depts
  const depts = new Map()
  const formulas = new Map()
  let names = []
  try {
    names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("_")).map((d) => d.name).sort()
  } catch {}
  for (const d of names) {
    const pack = readJson(path.join(dir, d, "pack.json"))
    const subs = asList(pack?.subs).map((s) => s.name)
    depts.set(d, { name: d, pack, subs })
    let files = []
    try {
      files = fs.readdirSync(path.join(dir, d, "formulas")).filter((f) => f.endsWith(".md")).sort()
    } catch {}
    for (const f of files) {
      try {
        const { header } = parseFormula(fs.readFileSync(path.join(dir, d, "formulas", f), "utf8"))
        if (!header?.id || formulas.has(header.id)) continue
        const home = homeOf(pack, header.id)
        formulas.set(header.id, {
          id: header.id,
          dept: d,
          sub: home.sub,
          via: home.via,
          stateDriven: Boolean(header.when?.stage_in),
          triggers: { en: asList(header.triggers?.en), ar: asList(header.triggers?.ar) },
        })
      } catch {}
    }
  }
  return { depts, formulas }
}

// ---- banks --------------------------------------------------------------------------------------
// Every departments/<d>/bank.jsonl (and _shared). A file that does not exist yet is simply absent.
export function loadBanks(root) {
  const dir = paths(root).depts
  let names = []
  try {
    names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
  } catch {}
  const files = []
  const questions = []
  for (const d of names) {
    const file = path.join(dir, d, "bank.jsonl")
    const text = readText(file)
    if (text == null) continue
    const rel = relOf(root, file)
    const errors = []
    let count = 0
    text.split("\n").forEach((raw, i) => {
      if (!raw.trim()) return
      let q
      try {
        q = JSON.parse(raw)
      } catch (e) {
        errors.push(`${rel}:${i + 1}: not valid JSON (${e.message})`)
        return
      }
      if (!q || typeof q !== "object" || Array.isArray(q)) {
        errors.push(`${rel}:${i + 1}: a line must be a JSON object`)
        return
      }
      count++
      questions.push({ ...q, _bank: d, _file: file, _rel: rel, _line: i + 1 })
    })
    files.push({ dept: d, file, rel, count, errors })
  }
  return { files, questions }
}
const strip = (q) => Object.fromEntries(Object.entries(q).filter(([k]) => !k.startsWith("_")))

// ---- personal data heuristic -------------------------------------------------------------------
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"
export function personalData(text) {
  const t = String(text).replace(/[٠-٩]/g, (c) => ARABIC_DIGITS.indexOf(c)).replace(/(?<=\d)[ \-.](?=\d)/g, "")
  if (/\d{7,}/.test(t)) return "a run of 7 or more digits"
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(text)) return "an email address"
  if (/(^|[^\w])@[\w.]{2,}/.test(text)) return "an @handle"
  return null
}

// ---- splits -------------------------------------------------------------------------------------
export const readLedger = (root) => readJson(paths(root).ledger) ?? {}
export const writeLedger = (root, ledger) => fs.writeFileSync(paths(root).ledger, JSON.stringify(sortedObj(ledger), null, 2) + "\n")
export function splitFor(salt, id, pct) {
  return (parseInt(sha(salt + id).slice(0, 8), 16) / 2 ** 32) * 100 < pct ? "holdout" : "train"
}
// Put `split` before `origin` (the order of the spec), else at the end.
function withSplit(q, split) {
  const out = {}
  let put = false
  for (const [k, v] of Object.entries(q)) {
    if (k === "origin" && !put) {
      out.split = split
      put = true
    }
    out[k] = v
  }
  if (!put) out.split = split
  return out
}
// Fill missing splits, keep line order and key order, record every id in the ledger (write-once).
export function assignSplits(root, { write = true } = {}) {
  const banks = loadBanks(root)
  const bp = readBlueprint(root)
  const pct = holdoutPct(root)
  const ledger = readLedger(root)
  const conflicts = []
  const given = []
  const assigned = []
  const byFile = new Map()
  for (const q of banks.questions) {
    if (typeof q.id !== "string" || !q.id) continue
    const led = ledger[q.id]
    if (q.split !== undefined) {
      if (!SPLITS.includes(q.split)) continue
      if (led && led !== q.split) conflicts.push(`${q._rel}:${q._line}: ${q.id} has split ${q.split} but the ledger recorded ${led}`)
      else if (!led) {
        ledger[q.id] = q.split
        given.push(q.id)
      }
      continue
    }
    const split = led ?? splitFor(bp.salt, q.id, pct)
    ledger[q.id] = split
    assigned.push(q.id)
    if (!byFile.has(q._file)) byFile.set(q._file, new Map())
    byFile.get(q._file).set(q._line, split)
  }
  if (conflicts.length) return { conflicts, assigned: [], recorded: [] }
  if (write) {
    for (const [file, lines] of byFile) {
      const rows = fs.readFileSync(file, "utf8").split("\n")
      for (const [ln, split] of lines) rows[ln - 1] = JSON.stringify(withSplit(JSON.parse(rows[ln - 1]), split))
      fs.writeFileSync(file, rows.join("\n"))
    }
    if (assigned.length || given.length) writeLedger(root, ledger)
  }
  return { conflicts, assigned, recorded: given }
}

// ---- lint ---------------------------------------------------------------------------------------
export function lint(root, { dept } = {}) {
  const world = loadWorld(root)
  const banks = loadBanks(root)
  const ledger = readLedger(root)
  const errors = [...lintBlueprint(root)]
  const notes = []
  for (const f of banks.files) errors.push(...f.errors)
  const seen = new Map()
  for (const q of banks.questions) {
    const at = `${q._rel}:${q._line}`
    const e = (m) => errors.push(`${at}: ${m}`)
    if (typeof q.id !== "string" || !q.id) e("id is missing")
    else if (seen.has(q.id)) e(`duplicate id ${q.id} (first at ${seen.get(q.id)})`)
    else seen.set(q.id, at)
    if (typeof q.prompt !== "string" || !q.prompt.trim()) e("prompt is missing")
    if (!LANGS.includes(q.lang)) e(`lang must be ar or en, got ${JSON.stringify(q.lang)}`)
    else if (typeof q.prompt === "string" && q.prompt.trim() && hasArabic(q.prompt) !== (q.lang === "ar")) notes.push(`${at}: lang ${q.lang} does not match the script of the prompt`)
    if (!KINDS.includes(q.kind)) e(`unknown kind ${JSON.stringify(q.kind)}`)
    if (!("formula" in q)) e("formula key is missing (null or an id)")
    else if (q.formula === null) {
      if (!("dept" in q)) e("formula is null, so dept is required as a key (a department, or null)")
      else if (q.dept !== null && !world.depts.has(q.dept)) e(`dept ${JSON.stringify(q.dept)} is not a department`)
      if (q.kind === "paraphrase" || q.kind === "near-miss") e(`a ${q.kind} names the formula it is about`)
      if (q._bank !== "_shared") e("a which-department question (formula null) belongs in departments/_shared/bank.jsonl")
    } else if (typeof q.formula !== "string" || !world.formulas.has(q.formula)) e(`formula ${JSON.stringify(q.formula)} does not exist on disk`)
    else if (q._bank !== "_shared" && world.formulas.get(q.formula).dept !== q._bank) e(`formula ${q.formula} belongs to ${world.formulas.get(q.formula).dept}, not ${q._bank}`)
    if (q.kind === "near-miss") {
      if (typeof q.not !== "string" || !world.formulas.has(q.not)) e(`near-miss: not ${JSON.stringify(q.not)} does not exist on disk`)
      else if (q.not === q.formula) e("near-miss: not must differ from formula")
    }
    if (q.kind === "paraphrase" && typeof q.formula === "string" && typeof q.prompt === "string") {
      const f = world.formulas.get(q.formula)
      const hit = f && [...f.triggers.en, ...f.triggers.ar].find((t) => hasPhrase(q.prompt, t))
      if (hit) e(`paraphrase contains the trigger phrase "${hit}" of its own formula`)
    }
    if (typeof q.prompt === "string") {
      const pd = personalData(q.prompt)
      if (pd) e(`personal data: ${pd}`)
    }
    if (q.split !== undefined) {
      if (!SPLITS.includes(q.split)) e(`split must be train or holdout, got ${JSON.stringify(q.split)}`)
      else if (ledger[q.id] && ledger[q.id] !== q.split) e(`split changed: ${q.id} is ${q.split}, the ledger recorded ${ledger[q.id]}`)
      else if (!ledger[q.id]) notes.push(`${at}: split of ${q.id} is not in the ledger yet (run split)`)
    }
  }
  const coverage = []
  for (const f of world.formulas.values()) {
    if (f.stateDriven || (dept && f.dept !== dept)) continue
    const mine = banks.questions.filter((q) => q.formula === f.id)
    const en = mine.filter((q) => q.kind === "paraphrase" && q.lang === "en").length
    const ar = mine.filter((q) => q.kind === "paraphrase" && q.lang === "ar").length
    const near = mine.filter((q) => q.kind === "near-miss").length
    if (en < NEED.en || ar < NEED.ar || near < NEED.near) coverage.push({ formula: f.id, en, ar, near })
  }
  return { errors, notes, coverage, banks: banks.files.map((f) => ({ file: f.rel, questions: f.count })), formulas: world.formulas.size }
}

// ---- import of the machine's labelled prompts -------------------------------------------------
export function importLabelled(root, file) {
  const j = readJson(file)
  if (!j || !Array.isArray(j.labelled) || !Array.isArray(j.holdout)) throw new Error("expected { labelled: [...], holdout: [...] }")
  const target = path.join(paths(root).shared, "bank.jsonl")
  const existing = loadBanks(root).questions.map((q) => q.id)
  const rows = []
  const add = (list, tag, split, origin) =>
    list.forEach((x, i) => {
      const id = `q.shared.${tag}${String(i + 1).padStart(2, "0")}`
      if (existing.includes(id)) return
      // a client school is named in one text: the bank is public
      const prompt = String(x.text).replace(/\bAl-Ibda\b/g, "the school")
      rows.push({ id, prompt, lang: hasArabic(prompt) ? "ar" : "en", formula: null, dept: x.dept ?? null, kind: "labelled", split, origin, added: "2026-12-11" })
    })
  add(j.labelled, "l", "train", "machine labelled (tuned against)")
  add(j.holdout, "h", "holdout", "machine holdout (never tuned against)")
  if (!rows.length) return { added: 0 }
  fs.mkdirSync(paths(root).shared, { recursive: true })
  const prev = readText(target) ?? ""
  fs.writeFileSync(target, prev + (prev && !prev.endsWith("\n") ? "\n" : "") + rows.map((r) => JSON.stringify(r)).join("\n") + "\n")
  const ledger = readLedger(root)
  for (const r of rows) ledger[r.id] ??= r.split
  writeLedger(root, ledger)
  return { added: rows.length }
}

// ---- the router under test ---------------------------------------------------------------------
// station.mjs binds its departments folder when it is imported, so import one instance per root
// (the query string makes a fresh module) with STATION_DEPT_DIR pointing there.
const stations = new Map()
export async function stationFor(root) {
  const dir = paths(root).depts
  if (stations.has(dir)) return stations.get(dir)
  const prev = process.env.STATION_DEPT_DIR
  process.env.STATION_DEPT_DIR = dir
  try {
    const mod = await import(`${pathToFileURL(path.join(path.dirname(SELF), "station.mjs")).href}?exam=${encodeURIComponent(dir)}`)
    stations.set(dir, mod)
    return mod
  } finally {
    if (prev === undefined) delete process.env.STATION_DEPT_DIR
    else process.env.STATION_DEPT_DIR = prev
  }
}
// An empty fixtures folder makes every external read (gh, ledgers, the live profile) answer empty: zero network.
let emptyFx = null
function offlineCtx() {
  if (!emptyFx) {
    emptyFx = fs.mkdtempSync(path.join(os.tmpdir(), "exam-fx-"))
    process.on("exit", () => fs.rmSync(emptyFx, { recursive: true, force: true }))
  }
  return { fixtures: emptyFx, today: new Date("2026-12-11T12:00:00"), produceHome: emptyFx }
}
// `without` is a train question's own id: the sentence reader leaves that one line out of its index (leave-one-out).
const ask = (st, dept, text, without = null) => {
  const r = st.match({ ...offlineCtx(), ...(without ? { without } : {}) }, dept, text, undefined, null)
  return { id: r.id ?? null, redirect: r.dept ?? null, by: r.by ?? null }
}

// A question of the shared (which-department) bank, typed in the department it belongs to, must stay there: `match` sends a
// prompt to another department when it holds one of that department's words and none of its own. This is the check
// that a new sub's name (script, product, finance) does not pull ordinary sentences out of the place they were typed.
export async function stay(root, { dept } = {}) {
  const world = loadWorld(root)
  const banks = loadBanks(root)
  const st = await stationFor(root)
  const rows = []
  for (const q of banks.questions) {
    if (typeof q.id !== "string" || q._bank !== "_shared") continue
    // the shared bank is the which-department bank: a question there keeps its department when it is given a formula
    const d = typeof q.dept === "string" ? q.dept : (world.formulas.get(q.formula)?.dept ?? null)
    if (!d || (dept && d !== dept)) continue
    const got = ask(st, d, q.prompt)
    rows.push({ id: q.id, layer: "stay", dept: d, kind: q.kind, moved_to: got.redirect, pass: !got.redirect })
  }
  return { asked: rows.length, pass: rows.filter((x) => x.pass).length, results: rows }
}

export async function runExam(root, { dept, reader = true } = {}) {
  const prevReader = process.env.STATION_READER
  if (!reader) process.env.STATION_READER = "0"
  try {
    return await runExamIn(root, { dept })
  } finally {
    if (prevReader === undefined) delete process.env.STATION_READER
    else process.env.STATION_READER = prevReader
  }
}
async function runExamIn(root, { dept } = {}) {
  const world = loadWorld(root)
  const banks = loadBanks(root)
  const st = await stationFor(root)
  const results = []
  const skipped = { state_driven: 0, department_layer: 0, unknown_formula: 0 }
  for (const q of banks.questions) {
    if (typeof q.id !== "string") continue
    if (q.formula == null) {
      skipped.department_layer++
      continue
    }
    const f = world.formulas.get(q.formula)
    if (!f) {
      skipped.unknown_formula++
      continue
    }
    if (dept && f.dept !== dept) continue
    if (f.stateDriven) {
      skipped.state_driven++
      continue
    }
    const got = ask(st, f.dept, q.prompt, q.split === "train" ? q.id : null)
    const r = { id: q.id, layer: "match", split: q.split ?? null, kind: q.kind, expected: q.formula, got: got.id, by: got.by, pass: got.id === q.formula && !got.redirect, wrong_fire: q.kind === "near-miss" && got.id === q.not }
    if (got.redirect) r.redirect = got.redirect
    results.push(r)
  }
  return { meta: { ran: results.length, router: "station.match", banks: banks.files.map((f) => f.rel), questions: banks.questions.length, skipped }, results }
}

// The positive control: a formula's own triggers must return it. Never part of a grade.
// pass / total per split and per kind, wrong fires per split, and where the answers came from
export function summarize(results) {
  const bag = () => ({ pass: 0, total: 0, wrong_fires: 0, wrong_answers: 0, answered: 0 })
  const split = {}
  const kind = {}
  const by = { phrase: 0, sentence: 0, other: 0 }
  for (const r of results) {
    for (const [m, k] of [[split, r.split ?? "unsplit"], [kind, r.kind ?? "?"]]) {
      const c = (m[k] ??= bag())
      c.total++
      if (r.pass) c.pass++
      if (r.wrong_fire) c.wrong_fires++
      if (r.got) c.answered++
      if (r.got && !r.pass) c.wrong_answers++
    }
    if (r.got) by[r.by === "phrase" || r.by === "sentence" ? r.by : "other"]++
  }
  return { split, kind, by }
}
export function formatSummary(sm) {
  const row = (name, c) => `  ${name.padEnd(11)} pass ${String(c.pass).padStart(4)}/${String(c.total).padEnd(4)} answered ${String(c.answered).padStart(4)}  wrong answers ${String(c.wrong_answers).padStart(4)}  wrong fires ${c.wrong_fires}`
  return [
    ...["train", "holdout"].filter((k) => sm.split[k]).map((k) => row(k, sm.split[k])),
    ...Object.entries(sm.kind).map(([k, c]) => row(k, c)),
    `  answers from: phrase ${sm.by.phrase}, sentence ${sm.by.sentence}${sm.by.other ? `, lane or hand-over ${sm.by.other}` : ""}`,
  ].join("\n")
}

export async function control(root, { dept } = {}) {
  const world = loadWorld(root)
  const st = await stationFor(root)
  let total = 0
  let pass = 0
  let stateDriven = 0
  const collisions = []
  const formulasClean = new Set()
  const formulasRun = new Set()
  for (const f of world.formulas.values()) {
    if (dept && f.dept !== dept) continue
    if (f.stateDriven) {
      stateDriven++
      continue
    }
    formulasRun.add(f.id)
    let clean = true
    for (const phrase of [...f.triggers.en, ...f.triggers.ar]) {
      total++
      const got = ask(st, f.dept, phrase)
      if (got.id === f.id && !got.redirect) pass++
      else {
        clean = false
        collisions.push({ phrase, expected: f.id, got: got.id, ...(got.redirect ? { redirect: got.redirect } : {}) })
      }
    }
    if (clean) formulasClean.add(f.id)
  }
  return { phrases: total, pass, formulas: formulasRun.size, formulas_clean: formulasClean.size, state_driven: stateDriven, collisions }
}

// ---- results from any runner ----------------------------------------------------------------------
export function normalizeResult(r) {
  if (!r || typeof r.id !== "string" || !LAYERS.includes(r.layer)) return null
  const out = { ...r }
  if (r.layer === "board" && Array.isArray(r.got)) out.pass = r.got.slice(0, 3).includes(r.expected)
  else out.pass = r.pass === true
  return out
}
export function readResultFiles(files) {
  const out = []
  for (const f of files) {
    const j = readJson(f)
    const list = Array.isArray(j) ? j : j?.results
    if (!Array.isArray(list)) throw new Error(`${f}: expected { results: [...] } or an array`)
    for (const r of list) {
      const n = normalizeResult(r)
      if (n) out.push(n)
    }
  }
  return out
}
// last one wins per (id, layer)
export function mergeResults(...lists) {
  const m = new Map()
  for (const l of lists) for (const r of l) m.set(`${r.id}|${r.layer}`, r)
  return [...m.values()]
}

// ---- sampling ---------------------------------------------------------------------------------------
// Deterministic: order by sha256(seed:id), train and holdout sampled separately, in proportion.
export function sample(qs, n, seed) {
  if (n === "all" || n == null || n >= qs.length) return [...qs]
  const hold = qs.filter((q) => q.split === "holdout")
  const train = qs.filter((q) => q.split !== "holdout")
  const nh = Math.min(hold.length, Math.round((n * hold.length) / qs.length))
  const nt = Math.min(train.length, n - nh)
  const take = (arr, k) => [...arr].sort((a, b) => (sha(`${seed}:${a.id}`) < sha(`${seed}:${b.id}`) ? -1 : 1)).slice(0, k)
  return [...take(train, nt), ...take(hold, Math.min(hold.length, n - nt))]
}
const union = (...lists) => {
  const m = new Map()
  for (const l of lists) for (const q of l) m.set(q.id, q)
  return [...m.values()]
}

// ---- the tree -------------------------------------------------------------------------------------------
const cell = () => ({ pass: 0, total: 0 })
function tally(qs, idx) {
  const layers = {}
  for (const layer of LAYERS) {
    // sentence: passes the sentence reader gave. They sit under the app's 0.6 bar, so the app does not act on them yet.
    const L = { split: {}, kind: {}, wrong_fires: 0, sentence: 0 }
    let any = false
    for (const q of qs) {
      const r = idx.get(`${q.id}|${layer}`)
      if (!r) continue
      any = true
      const sp = SPLITS.includes(q.split) ? q.split : "unsplit"
      for (const [bag, key] of [[L.split, sp], [L.kind, q.kind]]) {
        bag[key] ??= cell()
        bag[key].total++
        if (r.pass) bag[key].pass++
      }
      if (r.wrong_fire) L.wrong_fires++
      if (r.pass && r.by === "sentence") L.sentence++
    }
    if (any) layers[layer] = L
  }
  return layers
}
export function buildTree(root, results, { dept } = {}) {
  const world = loadWorld(root)
  const bank = loadBanks(root).questions.filter((q) => typeof q.id === "string")
  const bp = readBlueprint(root)
  const seed = bp.seed
  const lv = bp.levels
  const idx = new Map(results.map((r) => [`${r.id}|${r.layer}`, r]))
  const byFormula = new Map()
  for (const q of bank) if (typeof q.formula === "string") byFormula.set(q.formula, [...(byFormula.get(q.formula) ?? []), q])
  const shared = bank.filter((q) => q.formula == null)
  const own = (id) => byFormula.get(id) ?? []
  // a formula's sample for the sub's exam: its questions, then its near-misses
  const formulaExam = (id, lvl) => {
    const all = own(id)
    return union(sample(all.filter((q) => q.kind !== "near-miss"), lvl.per_formula, seed), sample(all.filter((q) => q.kind === "near-miss"), lvl.near_miss, seed))
  }
  const node = (level, name, qs, extra = {}) => ({ level, name, questions: qs.length, layers: tally(qs, idx), ...extra, children: [] })
  const company = []
  const deptNodes = []
  for (const d of world.depts.values()) {
    if (dept && d.name !== dept) continue
    const fs_ = [...world.formulas.values()].filter((f) => f.dept === d.name)
    const subNodes = []
    const subExams = []
    for (const s of d.subs) {
      const members = fs_.filter((f) => f.sub === s)
      const exam = union(...members.map((f) => formulaExam(f.id, lv.sub)))
      subExams.push(sample(exam, lv.department.per_sub, seed))
      const sn = node("sub", s, exam)
      sn.children = members.map((f) => formulaNode(f))
      subNodes.push(sn)
    }
    const ownFormulas = fs_.filter((f) => !f.sub)
    const ownExam = sample(union(...ownFormulas.map((f) => own(f.id))), lv.department.own, seed)
    const deptExam = union(...subExams, ownExam)
    const dn = node("department", d.name, deptExam)
    dn.children = [...subNodes, ...ownFormulas.map((f) => formulaNode(f))]
    deptNodes.push(dn)
    company.push(sample(deptExam, lv.company.per_department, seed))
  }
  function formulaNode(f) {
    const qs = sample(own(f.id), lv.formula.own, seed)
    return node("formula", f.id, qs, { ...(qs.length ? {} : { no_questions: true }), ...(f.stateDriven ? { state_driven: true } : {}) })
  }
  const sharedExam = dept ? [] : sample(shared, lv.company.shared, seed)
  const root_ = node("company", "company", union(...company, sharedExam))
  root_.children = deptNodes
  const known = new Set(bank.map((q) => q.id))
  return { tree: root_, unknown_results: results.filter((r) => !known.has(r.id)).length, unsplit: bank.filter((q) => !SPLITS.includes(q.split)).length }
}
export function flatten(tree, trail = []) {
  const p = [...trail, tree.name]
  const out = { [p.join("/")]: { level: tree.level, questions: tree.questions, layers: tree.layers } }
  for (const c of tree.children) Object.assign(out, flatten(c, p))
  return out
}
const fr = (c) => (c ? `${c.pass}/${c.total}` : "-")
export function formatNode(n, depth = 0) {
  const pad = "  ".repeat(depth)
  const head = `${pad}${n.level.padEnd(10)} ${n.name}`
  if (n.no_questions) return `${head}  ${n.state_driven ? "state-driven, no questions needed" : "no questions"}`
  const parts = []
  for (const layer of LAYERS) {
    const L = n.layers[layer]
    if (!L && layer !== "match") continue
    if (!L) {
      parts.push("match -")
      continue
    }
    const sp = Object.entries(L.split).map(([k, c]) => `${k} ${fr(c)}`).join(" ")
    const kd = Object.entries(L.kind).map(([k, c]) => `${k} ${fr(c)}`).join(" ")
    parts.push(`${layer} [${sp}] (${kd})${L.wrong_fires ? ` wrong fires ${L.wrong_fires}` : ""}${L.sentence ? ` by sentence ${L.sentence}` : ""}`)
  }
  return `${head}  q=${n.questions}  ${parts.join("  ")}`
}
export function formatTree(n, depth = 0) {
  return [formatNode(n, depth), ...n.children.map((c) => formatTree(c, depth + 1))].join("\n")
}

// ---- baselines ----------------------------------------------------------------------------------------------
export function saveBaseline(root, name, tree, meta) {
  const p = paths(root).scores
  const doc = readJson(p) ?? {}
  doc.baselines ??= {}
  const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" })
  doc.baselines[name] = { date: new Date().toISOString().slice(0, 10), router: "station.match", git: git.status === 0 ? git.stdout.trim() : null, counts: meta, units: flatten(tree) }
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, JSON.stringify(doc, null, 2) + "\n")
  return doc.baselines[name]
}
export function compareBaseline(root, name, tree) {
  const base = readJson(paths(root).scores)?.baselines?.[name]
  if (!base) throw new Error(`no baseline named ${name} in .claude/memory/unit-scores.json`)
  const cur = flatten(tree)
  const diffs = []
  for (const [unit, c] of Object.entries(cur)) {
    const b = base.units[unit]
    if (!b) {
      diffs.push({ unit, change: "new" })
      continue
    }
    for (const layer of LAYERS) {
      for (const sp of [...SPLITS, "unsplit"]) {
        const a = b.layers[layer]?.split?.[sp]
        const z = c.layers[layer]?.split?.[sp]
        if (!a && !z) continue
        if ((a?.pass ?? 0) !== (z?.pass ?? 0) || (a?.total ?? 0) !== (z?.total ?? 0)) diffs.push({ unit, layer, split: sp, before: a ?? { pass: 0, total: 0 }, after: z ?? { pass: 0, total: 0 } })
      }
    }
  }
  const dropped = diffs.filter((d) => d.split === "holdout" && d.after.pass < d.before.pass)
  return { baseline: name, git: base.git, diffs, dropped }
}

// ---- the gate -----------------------------------------------------------------------------------------------
export function gateOf(root, formulaId, results) {
  const bp = readBlueprint(root).gate
  const qs = loadBanks(root).questions.filter((q) => q.formula === formulaId)
  const idx = new Map(results.filter((r) => r.layer === "match").map((r) => [r.id, r]))
  const near = qs.filter((q) => q.kind === "near-miss")
  const wrong = near.filter((q) => idx.get(q.id)?.wrong_fire).length
  const hold = qs.filter((q) => q.split === "holdout" && idx.has(q.id))
  // a pass the sentence reader gave is a guess under the app's bar: it never opens autopilot
  const holdPass = hold.filter((q) => idx.get(q.id).pass && idx.get(q.id).by !== "sentence").length
  const reasons = []
  if (wrong > bp.near_miss_wrong) reasons.push(`${wrong} wrong fire(s) on near-misses, allowed ${bp.near_miss_wrong}`)
  if (hold.length < bp.holdout_min) reasons.push(`${hold.length} held-out prompts, need at least ${bp.holdout_min}`)
  if (holdPass < hold.length || holdPass < bp.holdout_pass) reasons.push(`${holdPass} of ${hold.length} held-out prompts pass, need ${bp.holdout_pass} of ${bp.holdout_pass} (all of them)`)
  return { formula: formulaId, near_misses: near.length, near_miss_wrong: wrong, holdout: hold.length, holdout_pass: holdPass, ok: reasons.length === 0, reasons }
}

// ---- CLI ---------------------------------------------------------------------------------------------------------
function parseArgs(argv) {
  const a = { _: [], results: [] }
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]
    if (t === "--json" || t === "--strict" || t === "--all") a[t.slice(2)] = true
    else if (t === "--no-reader") a.noReader = true
    else if (["--dept", "--save", "--compare"].includes(t)) a[t.slice(2)] = argv[++i]
    // --results takes every file up to the next flag: a second file given without the flag was dropped in silence
    else if (t === "--results") while (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--")) a.results.push(argv[++i])
    else a._.push(t)
  }
  return a
}
const say = (a, data, text) => console.log(a.json ? JSON.stringify(data, null, 2) : text)

async function main() {
  const a = parseArgs(process.argv.slice(2))
  const root = process.env.EXAM_ROOT ? path.resolve(process.env.EXAM_ROOT) : REPO
  const cmd = a._[0]
  try {
    if (cmd === "import-labelled") {
      if (!a._[1]) throw new Error("usage: import-labelled <file>")
      const r = importLabelled(root, a._[1])
      return say(a, r, `imported ${r.added} question(s) into departments/_shared/bank.jsonl`)
    }
    if (cmd === "lint") {
      const r = lint(root, { dept: a.dept })
      if (a.json) console.log(JSON.stringify(r, null, 2))
      else {
        for (const b of r.banks) console.log(`${b.file}: ${b.questions} questions`)
        if (!r.banks.length) console.log("no bank files yet")
        for (const e of r.errors) console.error(`exam lint: ${e}`)
        for (const n of r.notes) console.log(`note: ${n}`)
        for (const c of r.coverage) console.log(`coverage ${c.formula}: en ${c.en}/${NEED.en}, ar ${c.ar}/${NEED.ar}, near-miss ${c.near}/${NEED.near}`)
        console.log(`exam lint: ${r.errors.length} error(s), ${r.coverage.length} of ${r.formulas} formulas short of coverage`)
      }
      process.exit(r.errors.length || (a.strict && r.coverage.length) ? 1 : 0)
    }
    if (cmd === "split") {
      const r = assignSplits(root)
      if (r.conflicts.length) {
        for (const c of r.conflicts) console.error(`exam split: ${c}`)
        process.exit(1)
      }
      return say(a, r, `split: ${r.assigned.length} assigned, ${r.recorded.length} recorded as given`)
    }
    if (cmd === "control") {
      const r = await control(root, { dept: a.dept })
      return say(
        a,
        r,
        [`control: ${r.pass}/${r.phrases} trigger phrases return their own formula (${r.formulas_clean}/${r.formulas} formulas clean, ${r.state_driven} state-driven skipped)`, ...r.collisions.map((c) => `  collision: "${c.phrase}" expected ${c.expected}, got ${c.got ?? "none"}${c.redirect ? ` (redirected to ${c.redirect})` : ""}`)].join("\n"),
      )
    }
    if (cmd === "stay") {
      const r = await stay(root, { dept: a.dept })
      return say(a, r, [...r.results.filter((x) => !x.pass).map((x) => `MOVED ${x.id} [${x.dept}] -> ${x.moved_to}`), `stay: ${r.pass}/${r.asked} which-department questions stay where they were typed`].join("\n"))
    }
    if (cmd === "run") {
      const r = await runExam(root, { dept: a.dept, reader: !a.noReader })
      const sm = summarize(r.results)
      r.summary = sm
      return say(a, r, [...r.results.map((x) => `${x.pass ? "pass" : "FAIL"} ${x.id}${x.pass ? "" : `  expected ${x.expected} got ${x.got ?? "none"}`}${x.by === "sentence" ? "  (sentence)" : ""}${x.wrong_fire ? "  WRONG FIRE" : ""}`), `ran ${r.meta.ran} of ${r.meta.questions} questions in the match layer (${a.noReader ? "phrase only" : "phrase + sentence reader"})`, formatSummary(sm)].join("\n"))
    }
    if (cmd === "grade") {
      if (!a.results.length) throw new Error("usage: grade --results <file>")
      const results = readResultFiles(a.results)
      const { tree, unknown_results } = buildTree(root, results)
      const rows = Object.fromEntries(LAYERS.filter((l) => tree.layers[l]).map((l) => [l, tree.layers[l]]))
      return say(a, { results: results.length, unknown_results, layers: rows }, [`${results.length} results (${unknown_results} for ids not in a bank)`, ...Object.entries(rows).map(([l, L]) => `${l}: ${Object.entries(L.split).map(([k, c]) => `${k} ${fr(c)}`).join(" ")} (${Object.entries(L.kind).map(([k, c]) => `${k} ${fr(c)}`).join(" ")})`)].join("\n"))
    }
    if (cmd === "tree") {
      const ran = await runExam(root, { dept: a.dept })
      const results = mergeResults(ran.results, readResultFiles(a.results))
      const { tree, unsplit } = buildTree(root, results, { dept: a.dept })
      const out = { meta: { ...ran.meta, results: results.length, unsplit }, tree }
      let cmp = null
      if (a.save) saveBaseline(root, a.save, tree, { questions: ran.meta.questions, results: results.length })
      if (a.compare) cmp = compareBaseline(root, a.compare, tree)
      if (a.json) console.log(JSON.stringify(cmp ? { ...out, compare: cmp } : out, null, 2))
      else {
        console.log(formatTree(tree))
        if (unsplit) console.log(`note: ${unsplit} question(s) have no split yet (run split)`)
        if (a.save) console.log(`saved baseline ${a.save}`)
        if (cmp) {
          for (const d of cmp.diffs) console.log(d.change ? `  ${d.unit}: new unit` : `  ${d.unit} ${d.layer} ${d.split}: ${fr(d.before)} -> ${fr(d.after)}`)
          console.log(`compare ${a.compare}: ${cmp.diffs.length} change(s), ${cmp.dropped.length} holdout drop(s)`)
        }
      }
      process.exit(cmp?.dropped.length ? 1 : 0)
    }
    if (cmd === "gate") {
      if (!a._[1] && !a.all) throw new Error("usage: gate <formula id> | gate --all")
      const ran = await runExam(root)
      const merged = mergeResults(ran.results, readResultFiles(a.results))
      if (a.all) {
        // One run answers for every formula: a caller that asks about many (autopilot) pays for the exam once.
        const ids = [...new Set(loadBanks(root).questions.map((q) => q.formula).filter(Boolean))].sort()
        const gates = Object.fromEntries(ids.map((id) => [id, gateOf(root, id, merged)]))
        const yes = ids.filter((id) => gates[id].ok)
        return say(a, { gates }, `${ids.length} formulas, ${yes.length} may run unattended${yes.length ? ": " + yes.join(", ") : ""}`)
      }
      const g = gateOf(root, a._[1], merged)
      say(a, g, `${g.formula}: near-misses ${g.near_misses} (wrong fires ${g.near_miss_wrong}), held-out ${g.holdout_pass}/${g.holdout} -> ${g.ok ? "yes, may run unattended" : "no"}${g.reasons.length ? `\n  ${g.reasons.join("\n  ")}` : ""}`)
      process.exit(g.ok ? 0 : 1)
    }
  } catch (e) {
    console.error(`exam: ${e.message}`)
    process.exit(2)
  }
  console.error("usage: exam.mjs import-labelled|lint|split|control|run|grade|tree|gate  (see the header of this file)")
  process.exit(2)
}
if (process.argv[1] && path.resolve(process.argv[1]) === SELF) main()
