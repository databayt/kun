#!/usr/bin/env node
// job-schedule.mjs — when a self-scheduling job decides to run (databayt/kun#376).
//
//   import { decide, mergeSchedule, gatherFacts, loadSchedule } from "./job-schedule.mjs"
//
// A job whose engine.json entry lists `modes` ("auto" | "time" | "interval") is a 15-minute heartbeat that asks
// decide() whether now is the moment. The schedule lives in engine.json -> jobs.<key>.schedule and a per-machine
// override (the Machine app writes ~/.claude/state/<key>/config.json, same `schedule` shape) is merged over it.
//   time      go once per local day, once now >= `at` (HH:MM)
//   interval  go when now - last >= every_hours - 0.5 h (the heartbeat may fire a few minutes either side)
//   auto      go only when ALL hold: you are away (idle >= idle_minutes) OR it is night; on AC power (if need_power);
//             network up; load per core <= max_load_per_core; free disk >= min_disk_gb; the Claude harness is ready
//             (claude --version, kun-claude.sh, gh auth); >= min_gap_hours since the last run; no auto task running.
// decide() is pure: facts come in as { idleSec, onAC, network, loadPerCore, freeGb, harness, running }. A fact that is
// undefined or null (a probe failed) counts as NOT met, except `running` (unknown = not running; the harness probe
// already covers gh). gatherFacts() is the impure half: every probe has a timeout and nothing throws. On non-macOS a
// missing idle/power probe counts as idle / on AC. Node built-ins only.
import { execFile } from "node:child_process"
import fs from "node:fs"
import https from "node:https"
import os from "node:os"
import path from "node:path"

export const MODES = ["auto", "time", "interval"]
export const DEFAULT_SCHEDULE = {
  mode: "auto",
  at: "08:00",
  every_hours: 4,
  auto: { idle_minutes: 20, night: "23:00-07:00", min_gap_hours: 1, max_load_per_core: 0.7, min_disk_gb: 15, need_power: true },
}
const HOUR = 3600000

export const jobDir = (key, home = os.homedir()) => path.join(process.env.JOB_STATE_DIR || path.join(home, ".claude", "state"), key)
export const configFile = (key, home) => path.join(jobDir(key, home), "config.json")
export const statusFile = (key, home) => path.join(jobDir(key, home), "status.json")

const readJson = (p, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"))
  } catch {
    return d
  }
}
const isObj = (o) => o && typeof o === "object" && !Array.isArray(o)

// Pure: defaults <- engine.json schedule <- machine override. `auto` merges key by key; an unknown mode falls back to auto.
export function mergeSchedule(...layers) {
  const out = { ...DEFAULT_SCHEDULE, auto: { ...DEFAULT_SCHEDULE.auto } }
  for (const l of layers) {
    if (!isObj(l)) continue
    for (const [k, v] of Object.entries(l)) {
      if (k === "auto") {
        if (isObj(v)) Object.assign(out.auto, v)
      } else if (v !== undefined && v !== null) out[k] = v
    }
  }
  if (!MODES.includes(out.mode)) out.mode = "auto"
  return out
}
export function loadSchedule(key, root, home) {
  const engine = readJson(path.join(root, ".claude", "engine.json"), {})?.jobs?.[key]
  return mergeSchedule(engine?.schedule, readJson(configFile(key, home), {})?.schedule)
}

const toMs = (t) => {
  if (t == null) return null
  if (t instanceof Date) return t.getTime()
  if (typeof t === "number") return Number.isFinite(t) ? t : null
  const m = Date.parse(t)
  return Number.isFinite(m) ? m : null
}
const parseHHMM = (s) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? "").trim())
  return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null
}
const minutesOfDay = (d) => d.getHours() * 60 + d.getMinutes()
const dayKey = (d) => d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate()
// "23:00-07:00" may wrap midnight; start == end is an empty window.
export function inWindow(d, win) {
  const [a, b] = String(win ?? "").split("-").map(parseHHMM)
  if (a == null || b == null || a === b) return false
  const m = minutesOfDay(d)
  return a < b ? m >= a && m < b : m >= a || m < b
}
const ago = (ms) => (ms < 90 * 60000 ? Math.max(0, Math.round(ms / 60000)) + " min" : Math.round(ms / HOUR * 10) / 10 + " h")

// Pure: { go, why, blockers? }. why is one short plain sentence; blockers (auto mode) names every condition that fails.
export function decide({ schedule, now, last, facts }) {
  const s = mergeSchedule(schedule)
  const nowMs = toMs(now) ?? Date.now()
  const d = new Date(nowMs)
  const lastMs = toMs(last)
  const f = facts ?? {}
  if (s.mode === "time") {
    const at = parseHHMM(s.at)
    if (at == null) return { go: false, why: "waiting: the time \"" + s.at + "\" is not HH:MM" }
    if (minutesOfDay(d) < at) return { go: false, why: "waiting: next run at " + s.at }
    if (lastMs != null && dayKey(new Date(lastMs)) === dayKey(d)) return { go: false, why: "waiting: already ran today, next at " + s.at + " tomorrow" }
    return { go: true, why: "go: the " + s.at + " slot" }
  }
  if (s.mode === "interval") {
    const every = Number(s.every_hours) > 0 ? Number(s.every_hours) : 4
    if (lastMs != null && nowMs - lastMs < (every - 0.5) * HOUR) return { go: false, why: "waiting: last run " + ago(nowMs - lastMs) + " ago, every " + every + " h" }
    return { go: true, why: "go: every " + every + " h" }
  }
  const a = s.auto
  const night = inWindow(d, a.night)
  const idleMin = typeof f.idleSec === "number" ? Math.floor(f.idleSec / 60) : null
  const away = idleMin != null && idleMin >= a.idle_minutes
  // Every condition that fails, not only the first: "on battery" alone hid a full disk for days.
  const blockers = [
    lastMs != null && nowMs - lastMs < a.min_gap_hours * HOUR && "last run " + ago(nowMs - lastMs) + " ago (minimum gap " + a.min_gap_hours + " h)",
    f.running === true && "an auto task is still running",
    !night && !away && (idleMin == null ? "cannot tell whether you are away" : "you are active (idle " + idleMin + " min)"),
    a.need_power && f.onAC !== true && "on battery",
    f.network !== true && "no network",
    !(typeof f.loadPerCore === "number" && f.loadPerCore <= a.max_load_per_core) && "the Mac is busy (load " + (typeof f.loadPerCore === "number" ? f.loadPerCore.toFixed(2) : "unknown") + " per core)",
    !(typeof f.freeGb === "number" && f.freeGb >= a.min_disk_gb) && "low disk (" + (typeof f.freeGb === "number" ? Math.floor(f.freeGb) : "?") + " GB free)",
    f.harness !== true && "the Claude harness is not ready",
  ].filter(Boolean)
  if (blockers.length) return { go: false, why: "waiting: " + blockers[0], blockers }
  return { go: true, why: "go: " + (night ? "night shift" : "you have been idle " + idleMin + " min") + (f.onAC === true ? ", on power" : "") }
}

// ── probe parsers (pure) ───────────────────────────────────────────────────
export const parseIdle = (out) => {
  const m = /"HIDIdleTime"\s*=\s*(\d+)/.exec(out ?? "")
  return m ? Number(m[1]) / 1e9 : null
}
export const parsePower = (out) => (/AC Power/.test(out ?? "") ? true : /Battery Power/.test(out ?? "") ? false : null)
export const parseDf = (out) => {
  const row = String(out ?? "").trim().split("\n")[1]?.trim().split(/\s+/)
  const kb = Number(row?.[3])
  return Number.isFinite(kb) ? kb / 1048576 : null
}

// ── facts (impure; never throws) ───────────────────────────────────────────
// /usr/sbin holds ioreg, and a launchd job's PATH leaves it out: without it every daytime tick "cannot tell whether you are away".
const run = (cmd, args, timeout = 8000) =>
  new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PATH: process.env.PATH + ":/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin:" + path.join(os.homedir(), ".local", "bin") } }, (err, stdout) => resolve({ ok: !err, out: String(stdout ?? "") }))
    } catch {
      resolve({ ok: false, out: "" })
    }
  })
const head = (url, timeout = 5000) =>
  new Promise((resolve) => {
    try {
      const req = https.request(url, { method: "HEAD", timeout, headers: { "user-agent": "kun-job-schedule" } }, (res) => (res.resume(), resolve(true)))
      req.on("timeout", () => (req.destroy(), resolve(false)))
      req.on("error", () => resolve(false))
      req.end()
    } catch {
      resolve(false)
    }
  })
export async function gatherFacts({ home = os.homedir(), platform = process.platform } = {}) {
  const mac = platform === "darwin"
  const [idle, batt, net, df, claude, auth, running] = await Promise.all([
    mac ? run("ioreg", ["-c", "IOHIDSystem"]) : null,
    mac ? run("pmset", ["-g", "batt"]) : null,
    head("https://api.github.com"),
    run("df", ["-k", "/"]),
    run("claude", ["--version"]),
    run("gh", ["auth", "status"]),
    run("gh", ["search", "issues", "--owner", "databayt", "--state", "open", "--label", "queue:running", "--label", "auto", "--limit", "1", "--json", "number"], 15000),
  ])
  let busy = null
  try {
    busy = running.ok ? JSON.parse(running.out).length > 0 : null
  } catch {}
  return {
    idleSec: mac ? parseIdle(idle?.out) : Infinity,
    onAC: mac ? parsePower(batt?.out) : true,
    network: net,
    loadPerCore: os.loadavg()[0] / Math.max(1, os.cpus().length),
    freeGb: df.ok ? parseDf(df.out) : null,
    harness: claude.ok && auth.ok && fs.existsSync(path.join(home, ".claude", "bin", "kun-claude.sh")),
    running: busy,
  }
}
