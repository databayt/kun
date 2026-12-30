#!/usr/bin/env node
// textbook — the textbook line for the Kun app (R&D > Curriculum). No AI: it reads the catalog's own files
// through `pnpm books`, and starts or steers the nightly loop (scripts/textbook/loop.sh).
//
//   node .claude/scripts/textbook.mjs list [--json]          every book's nine stages, what waits, the loop's state
//   node .claude/scripts/textbook.mjs run <id> [--json]      start this book's next automatic step in the background
//   node .claude/scripts/textbook.mjs first <id> | later <id>   put a book at the head of the nightly loop, or back
//   node .claude/scripts/textbook.mjs pause | resume         the loop's kill switch
//   node .claude/scripts/textbook.mjs decide <id> retry|same|different
//        retry: try a set-aside book again · same/different: what a person saw on moalimee.com (robots.txt bars Claude)
//   node .claude/scripts/textbook.mjs decide <id> reviewed   a person looked at the pages whose print nobody can read, and accepts them marked
//   node .claude/scripts/textbook.mjs materials <id> [--json]        the links found for its lessons, by chapter
//   node .claude/scripts/textbook.mjs approve <id> <c1> [m-id,…]     publish a chapter's links, without the ones named
//
// A computer without ~/catalog reads the published index instead: books and gates, no actions.

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFile, spawn } from "node:child_process"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const CATALOG = process.env.CATALOG || path.join(os.homedir(), "catalog")
const LOOP = path.join(REPO, "scripts", "textbook", "loop.sh")
const INDEX = "https://cdn.databayt.org/catalog/index.json"
const STAGES = ["source", "edition", "outline", "transcribe", "verify", "lessons", "study", "materials", "live"]
const work = (...p) => path.join(CATALOG, ".work", ...p)
const FIRST = () => work(".textbook-loop", "first")
const LOCK = path.join(os.homedir(), ".claude", ".textbook-loop.lock")
const run = promisify(execFile)
/** The app starts this with the PATH of a Finder window; the shell scripts need pnpm, node, gh and claude (the loop's plist has the same list). */
export const toolPath = (now = process.env.PATH ?? "", home = os.homedir()) =>
  [...new Set([...now.split(":").filter(Boolean), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", path.join(home, ".local", "bin")])].join(":")
const env = { ...process.env, PATH: toolPath() }

// ---- pure parts ------------------------------------------------------------------------------------
/** sd-g12-arabic-grammar → { cur, grade, subject }, or null. */
export function parseId(id) {
  const m = /^([a-z]{2,})-(g\d{1,2})-([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(String(id ?? ""))
  return m && { cur: m[1], grade: m[2], subject: m[3] }
}
/** The step a book can take without a person: what to start, or why nothing can start. */
export function stepOf(book, study) {
  switch (book.next) {
    case null:
      return { can: false, why: "finished" }
    case "transcribe":
    case "verify":
      return { can: true, mode: "tick" }
    case "lessons":
    case "study":
    case "materials":
      if (book.next === "materials" && book.facts && book.facts.materials + book.facts.materialsWaiting >= book.facts.lessons)
        return { can: false, why: "approve" }
      return study.includes(book.id) ? { can: true, mode: "study" } : { can: false, why: "study-not-open" }
    case "live":
      return { can: false, why: "next-tick" }
    default: // source, edition, outline
      return { can: false, why: "person" }
  }
}
/** The published index as the same rows, for a computer that has no catalog. It knows gates, not stages. */
export function fromIndex(index, cur) {
  const c = index.curricula.find((x) => x.id === cur)
  return (c?.grades ?? []).flatMap((g) =>
    g.subjects.map((s) => {
      const stages = Object.fromEntries(STAGES.map((k) => [k, false]))
      Object.assign(stages, { source: !!s.assets?.textbook, edition: s.gates.book, outline: s.gates.structure, transcribe: s.gates.twin, study: s.gates.assessment })
      return { id: s.id, grade: g.id, subject: s.subject, title: s.title, stages, next: STAGES.find((k) => !stages[k]) ?? null }
    }),
  )
}
/** `approve` takes one chapter and the ids of links to leave out, nothing else. */
export function approveArgs(chapter, drop) {
  if (!/^c\d{1,3}$/.test(chapter ?? "")) throw new Error(`not a chapter: ${chapter}`)
  if (drop && !/^[a-z0-9-]+(,[a-z0-9-]+)*$/.test(drop)) throw new Error("not a list of link ids")
  return [chapter, ...(drop ? ["--drop", drop] : [])]
}
/** The pages of a held-back book a person can look at, from its last run: still disputed, and unreadable in print. */
export function reviewOf(run, reasons) {
  const nums = (v) => (Array.isArray(v) ? v.filter((n) => Number.isInteger(n) && n > 0) : [])
  const [open, unreadable] = [nums(run?.unresolved), nums(run?.unreadable)]
  if (!open.length && !unreadable.length) return null
  // The catalog gate's own words when more than 5 % of a book is unreadable (scripts/lib/gate.ts).
  return { open, unreadable, ask: unreadable.length > 0 && !open.length && reasons.some((r) => r.includes("a person reviews the scan")) }
}
export const withFirst = (ids, id) => [...ids.filter((x) => x !== id), id]

// ---- state ------------------------------------------------------------------------------------------
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) } catch { return null } }
const engine = () => readJson(path.join(REPO, ".claude", "engine.json"))?.textbook ?? {}
const readFirst = () => { try { return fs.readFileSync(FIRST(), "utf8").split("\n").filter(parseId) } catch { return [] } }
function lastLine() {
  const dir = path.join(os.homedir(), ".claude", "logs")
  try {
    const f = fs.readdirSync(dir).filter((x) => /^textbook-loop-\d{4}-\d\d-\d\d\.log$/.test(x)).sort().at(-1)
    const line = fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter((l) => /^\[\d\d:\d\d:\d\d\] [▶◀⛔]/.test(l)).at(-1)
    return line ? { on: f.slice(14, 24), text: line.replace(/^\[(\d\d:\d\d):\d\d\] /, "$1 ") } : null
  } catch {
    return null
  }
}

async function list() {
  const cur = engine().loop?.curriculum ?? "sd"
  if (!fs.existsSync(path.join(CATALOG, "package.json"))) {
    const r = await fetch(INDEX, { signal: AbortSignal.timeout(15000) })
    if (!r.ok) throw new Error(`the published index answered ${r.status}`)
    return { remote: true, stages: STAGES, books: fromIndex(await r.json(), cur), waiting: [], loop: null }
  }
  // tsx directly, not pnpm: the app's PATH may not have it.
  const tsx = path.join(CATALOG, "node_modules", ".bin", "tsx")
  const { stdout } = await run(tsx, ["scripts/books.ts", cur, "--json"], { cwd: CATALOG, env, maxBuffer: 64e6 })
  const d = JSON.parse(stdout)
  const first = [...new Set([...(engine().loop?.first ?? []), ...readFirst()])]
  const study = engine().study?.books ?? []
  const held = (id) => d.waiting.filter((w) => w.id === id && w.kind === "pages").map((w) => w.text)
  const books = d.books.map((b) => ({
    ...b,
    review: held(b.id).length ? reviewOf(readJson(work(b.path, "pages-md-verify", "run.json")), held(b.id)) : null,
    first: first.includes(b.id),
    fixed: (engine().loop?.first ?? []).includes(b.id),
    step: stepOf(b, study),
    person: readJson(work("ledger", `${b.id}.json`))?.moalimee ?? null,
  }))
  return {
    remote: false,
    stages: d.stages,
    books,
    waiting: d.waiting,
    loop: { paused: fs.existsSync(work(".textbook-off")), running: fs.existsSync(LOCK), ticks: engine().loop?.ticks ?? [], first, last: lastLine() },
  }
}

function start(id, book) {
  if (fs.existsSync(LOCK)) throw new Error("the loop is already working on a book")
  if (fs.existsSync(work(".textbook-off"))) throw new Error("the loop is paused")
  const { grade, subject } = parseId(id)
  const args = book.step.mode === "study" ? ["--study", id] : ["--tick", "--force", "--grade", grade, "--subject", subject]
  // Detached, so it outlives the app; it writes its own log, ledger and issue comment.
  spawn("bash", [LOOP, ...args], { detached: true, stdio: "ignore", cwd: REPO, env }).unref()
}

const loopSh = (...a) => run("bash", [LOOP, ...a], { env })
async function materials(id, ...args) {
  const { cur, grade, subject } = parseId(id)
  const [cmd, ...rest] = args
  const tsx = path.join(CATALOG, "node_modules", ".bin", "tsx")
  return (await run(tsx, ["scripts/materials.ts", cmd, `${cur}/${grade}/${subject}`, ...rest], { cwd: CATALOG, env, maxBuffer: 16e6 })).stdout
}
async function main([cmd, id, verdict, drop]) {
  if (cmd === "list") return list()
  if (cmd === "pause" || cmd === "resume") return void (await loopSh(`--${cmd}`))
  if (!["run", "first", "later", "decide", "materials", "approve"].includes(cmd)) throw new Error("usage: list | materials <id> | approve <id> <chapter> [ids] | run <id> | first <id> | later <id> | pause | resume | decide <id> retry|reviewed|same|different")
  if (!parseId(id)) throw new Error(`not a book id: ${id}`)
  if (cmd === "materials") return JSON.parse(await materials(id, "pending", "--json"))
  if (cmd === "approve") {
    const args = approveArgs(verdict, drop)
    if (fs.existsSync(LOCK)) throw new Error("the loop is working on a book: approve when it is done")
    await materials(id, "approve", ...args)
    const { cur, grade, subject } = parseId(id)
    // Checks, commit and upload take a minute; the approval itself is already on disk, and the next landing retries.
    fs.mkdirSync(work(".textbook-loop"), { recursive: true })
    const log = fs.openSync(work(".textbook-loop", "approve.log"), "a")
    spawn("bash", [path.join(REPO, "scripts", "textbook", "land-study.sh"), `${cur}/${grade}/${subject}`], { detached: true, stdio: ["ignore", log, log], cwd: REPO, env }).unref()
    return
  }
  const d = await list()
  if (d.remote) throw new Error("this computer has no catalog: books can be read here, not run")
  const book = d.books.find((b) => b.id === id)
  if (!book) throw new Error(`no such book: ${id}`)
  if (cmd === "run") {
    if (!book.step.can) throw new Error(`nothing to start: ${book.step.why}`)
    return start(id, book)
  }
  if (cmd === "first" || cmd === "later") {
    const rest = readFirst()
    fs.mkdirSync(path.dirname(FIRST()), { recursive: true })
    fs.writeFileSync(FIRST(), (cmd === "first" ? withFirst(rest, id) : rest.filter((x) => x !== id)).map((x) => `${x}\n`).join(""))
    return
  }
  if (verdict === "retry") return void (await loopSh("--unblock", id))
  if (verdict === "reviewed") {
    if (!book.review?.ask) throw new Error("no unreadable pages of this book wait for a person")
    if (fs.existsSync(LOCK)) throw new Error("the loop is working on a book: accept when it is done")
    // It writes the date on the staged twin, which also brings the book back into the nightly line.
    const settle = path.join(REPO, ".claude", "skills", "textbook", "scripts", "textbook-settle.py")
    return void (await run("python3", [settle, work(book.path), "--reviewed", new Date().toISOString().slice(0, 10)], { env }))
  }
  if (verdict !== "same" && verdict !== "different") throw new Error("decide: retry, reviewed, same or different")
  const f = work("ledger", `${id}.json`)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, JSON.stringify({ ...(readJson(f) ?? { id }), moalimee: { verdict, on: new Date().toISOString().slice(0, 10) } }, null, 1) + "\n")
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const json = process.argv.includes("--json")
  main(process.argv.slice(2).filter((a) => a !== "--json")).then(
    (d) => {
      if (json || !d?.books) return console.log(JSON.stringify(d ?? { ok: true }))
      for (const b of d.books) console.log(`${b.id.padEnd(34)} ${d.stages.map((s) => (b.stages[s] ? "●" : "○")).join("")} ${b.next ?? "finished"}`)
      console.log(`${d.waiting.length} waiting · loop: ${JSON.stringify(d.loop)}`)
    },
    (e) => {
      console.error(e.message.split("\n")[0])
      process.exit(1)
    },
  )
}
