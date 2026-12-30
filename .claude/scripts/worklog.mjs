#!/usr/bin/env node
// worklog.mjs — what was done in Claude Code and in Kun on one day, in counts (kun#622).
//
//   node ~/kun/.claude/scripts/worklog.mjs                 today, as text
//   node ~/kun/.claude/scripts/worklog.mjs --day 2026-12-29
//   node ~/kun/.claude/scripts/worklog.mjs --days 7        each of the last 7 days (rewrites their files)
//   node ~/kun/.claude/scripts/worklog.mjs --json
//
// Zero tokens, no network. Reads ~/.claude/projects/**/*.jsonl and Kun's sessions.json, writes
// ~/.claude/state/worklog/<day>.json. Only counts, tool names and fixed labels are written: never a prompt, a command,
// a path or a file name. Days are local days.
//
// Doors: `terminal` (typed in the CLI), `kun` (a session Kun's sessions.json names), `headless` (scripts and jobs),
// or the entrypoint's own name. A Kun chat runs Claude headless, so the session id is what tells them apart.
// What it cannot see: a skill read inline, and a correction worded in a way FIX does not know (a floor, not a total).
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import readline from "node:readline"
import { fileURLToPath } from "node:url"

const HOME = os.homedir()
const DAY_MS = 864e5
// `\b` knows Latin letters only, so the end of an Arabic word is asked for by hand.
const FIX = /^(no\b|nope|wrong|not (that|this|what)|that'?s not|you (forgot|missed|didn'?t|broke)|still (not|broken|the same)|why did you|undo|revert|(لا|غلط|خطأ|مازال|ما زال|ليس هذا)(?![\u0600-\u06ff]))/i
const VIDEO = /\.(mp4|mov|m4v|webm|mkv)\b|youtu\.?be/i
const VIDEO_CMD = /\b(ffmpeg|ffprobe|yt-dlp|whisper(-cli)?)\b/

export const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }

/** Why a tool call failed, as one of a few fixed labels: the text itself may hold private words. */
export function cause(tool, text) {
  const t = String(text || "").slice(0, 600)
  if (/hook error|PreToolUse/.test(t)) return "stopped by our hook"
  if (/denied|requires approval|requested permissions|can't be checked|said no|doesn't want to proceed|Access denied/i.test(t)) return "permission"
  if (/File does not exist|No such file|Path does not exist|ENOENT/i.test(t)) return "path not found"
  if (/timed? ?out|timeout/i.test(t)) return "timeout"
  if (/String to replace not found|has not been read|modified since/i.test(t)) return "edit did not match"
  if (/validation error|InputValidation|Invalid arguments/i.test(t)) return "wrong arguments"
  if (/limit|quota|429/i.test(t) && /reached|exceed|rate/i.test(t)) return "service limit"
  if (/^Exit code/.test(t)) return "command failed"
  return tool.startsWith("mcp__") ? "tool server error" : "other"
}

const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b?.type === "text").map((b) => b.text).join(" ") : "")
const bump = (o, k, n = 1) => { o[k] = (o[k] || 0) + n }
export const empty = () => ({ sessions: new Set(), prompts: 0, corrections: 0, stopped: 0, refused: 0, video: 0, turns: 0, busy_ms: 0, out_tokens: 0, compactions: 0, tools: {}, errors: {}, video_cmds: 0, subagent_calls: 0, projects: {} })

/** Adds one transcript line to `days[day][door]`. `ctx` lives as long as its file; `seen` drops copies across files. */
export function take(d, ctx, days, wanted, kun, seen) {
  const day = d.timestamp && localDay(d.timestamp)
  if (!day || !wanted.has(day)) return
  if (d.uuid) { if (seen.has(d.uuid)) return; seen.add(d.uuid) }
  if (d.entrypoint) ctx.entry = d.entrypoint
  const door = kun.has(d.sessionId) ? "kun" : ctx.entry === "cli" ? "terminal" : ctx.entry === "sdk-cli" ? "headless" : ctx.entry || "unknown"
  // Bookkeeping lines before the first real one carry no entrypoint: they are nobody's work.
  if (door === "unknown" && d.type !== "user" && d.type !== "assistant") return
  const s = ((days[day] ||= {})[door] ||= empty())
  const side = ctx.sub || !!d.isSidechain, c = d.message?.content
  if (d.sessionId) s.sessions.add(d.sessionId)
  if (d.type === "system" && !side) {
    if (d.subtype === "turn_duration") { s.turns++; s.busy_ms += d.durationMs || 0 }
    if (d.subtype === "compact_boundary") s.compactions++
  }
  if (d.type === "user") {
    if (d.toolDenialKind === "user-rejected") s.refused++
    if (d.interruptedBySendNow === true || d.interruptedMessageId || d.toolUseResult?.interrupted === true) s.stopped++
    const words = textOf(c).trim()
    const typed = !side && !d.isMeta && words && !words.startsWith("<") && !words.startsWith("[Request interrupted")
      && (d.origin ? d.origin.kind === "human" : door !== "terminal" || d.promptSource === undefined || d.promptSource === "typed")
    if (typed) {
      s.prompts++; bump(s.projects, ctx.project)
      if (FIX.test(words)) s.corrections++
      if (VIDEO.test(words)) s.video++
    }
    if (Array.isArray(c)) for (const b of c) if (b?.type === "tool_result" && b.is_error) {
      const tool = ctx.names.get(b.tool_use_id) || "unknown"
      const e = (s.errors[tool] ||= {}); bump(e, d.toolDenialKind ? "permission" : cause(tool, textOf(b.content)))
    }
  }
  if (d.type === "assistant") {
    const id = d.message?.id
    if (id) { const now = d.message.usage?.output_tokens || 0, was = seen.get(id) || 0; if (now > was) { s.out_tokens += now - was; seen.set(id, now) } }
    if (Array.isArray(c)) for (const b of c) if (b?.type === "tool_use" && !ctx.names.has(b.id)) {
      ctx.names.set(b.id, b.name); bump(s.tools, b.name)
      if (side) s.subagent_calls++
      if (b.name === "Bash" && VIDEO_CMD.test(b.input?.command || "")) s.video_cmds++
    }
  }
}

/** A Set and a Map in one: `seen.has/add` for line ids, `seen.get/set` for a message's tokens. */
export const makeSeen = () => { const ids = new Set(), tok = new Map(); return { has: (k) => ids.has(k), add: (k) => ids.add(k), get: (k) => tok.get(k), set: (k, v) => tok.set(k, v) } }

function files(root, since) {
  const out = []
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith(".jsonl")) { const st = fs.statSync(p); if (st.mtimeMs >= since) out.push(p) } } }
  try { walk(root) } catch {}
  return out
}

async function read(p, root, ...rest) {
  const rel = path.relative(root, p).split(path.sep)
  const project = rel[0].replace(/^-Users-[^-]+-?/, "").split("-")[0] || "home"
  const ctx = { sub: rel.includes("subagents") || path.basename(p).startsWith("agent-"), project, names: new Map(), entry: null }
  for await (const line of readline.createInterface({ input: fs.createReadStream(p, { highWaterMark: 1 << 20 }), crlfDelay: Infinity })) {
    let d; try { d = JSON.parse(line) } catch { continue }
    take(d, ctx, ...rest)
  }
}

export function kunSessions(home = HOME) {
  const found = new Set(), dir = path.join(process.env.KUN_HOME || path.join(home, ".kun"), "machine")
  const uuid = /"(?:sessionId|session|id|cliSession)"\s*:\s*"([0-9a-f]{8}-[0-9a-f-]{27})"/g
  try { for (const m of fs.readFileSync(path.join(dir, "sessions.json"), "utf8").matchAll(uuid)) found.add(m[1]) } catch {}
  try { for (const m of fs.readFileSync(path.join(dir, "prompts.jsonl"), "utf8").matchAll(/"sessionId"\s*:\s*"([0-9a-f-]{36})"/g)) found.add(m[1]) } catch {}
  return found
}

export const close = (doors) => Object.fromEntries(Object.entries(doors).map(([k, v]) => [k, { ...v, sessions: v.sessions.size }]))
const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n)

function text(day, doors) {
  const out = [`${day}`]
  for (const [door, s] of Object.entries(doors).sort((a, b) => b[1].prompts - a[1].prompts)) {
    const calls = Object.values(s.tools).reduce((a, b) => a + b, 0), bad = {}
    for (const e of Object.values(s.errors)) for (const [k, n] of Object.entries(e)) bump(bad, k, n)
    const failed = Object.values(bad).reduce((a, b) => a + b, 0)
    out.push(`  ${door}: ${s.prompts} prompts, ${s.sessions} sessions, ${Math.round(s.busy_ms / 6e4)} min working, ${Math.round(s.out_tokens / 1e3)}k tokens written`)
    out.push(`    ${calls} tool calls, ${failed} failed${failed ? ` (${top(bad, 4).map(([k, n]) => `${k} ${n}`).join(", ")})` : ""}`)
    out.push(`    corrected ${s.corrections}, stopped ${s.stopped}, refused ${s.refused}, context compacted ${s.compactions}, video prompts ${s.video}, video commands ${s.video_cmds}`)
    out.push(`    most used: ${top(s.tools, 6).map(([k, n]) => `${k} ${n}`).join(", ")}`)
  }
  return out.join("\n")
}

async function main() {
  const a = process.argv.slice(2), val = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined }
  const last = val("--day") || localDay(Date.now()), n = Math.max(1, Math.min(31, Number(val("--days") || 1)))
  const noon = new Date(`${last}T12:00:00`).getTime()
  if (Number.isNaN(noon)) { console.error("worklog: --day takes YYYY-MM-DD"); process.exit(2) }
  const list = [...Array(n)].map((_, i) => localDay(noon - i * DAY_MS)).reverse(), wanted = new Set(list), days = {}
  const root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(HOME, ".claude"), "projects")
  const all = files(root, new Date(`${list[0]}T00:00:00`).getTime()), kun = kunSessions(), seen = makeSeen()
  // Four files at a time: quick, and it never holds more than a few megabytes.
  await Promise.all([...Array(4)].map(async () => { for (let p; (p = all.pop()); ) await read(p, root, days, wanted, kun, seen) }))
  const dir = path.join(HOME, ".claude/state/worklog"); fs.mkdirSync(dir, { recursive: true })
  const done = list.map((day) => ({ day, doors: close(days[day] || {}) }))
  for (const d of done) { const f = path.join(dir, `${d.day}.json`); fs.writeFileSync(`${f}.tmp`, JSON.stringify({ v: 1, ...d }, null, 1)); fs.renameSync(`${f}.tmp`, f) }
  console.log(a.includes("--json") ? JSON.stringify(done, null, 1) : done.map((d) => text(d.day, d.doors)).join("\n\n"))
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
