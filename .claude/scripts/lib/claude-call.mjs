// claude-call.mjs — how a script starts one unattended Claude run, on any system (databayt/kun#630). On the Mac it is
// kun-claude.sh, as always. On Windows that script has no python3, so it is dispatch/claude-run.mjs, with the same budget,
// the same mandate guard and the same exit 75 when the plan is used up. Pure: it returns what to run.
import os from "node:os"
import path from "node:path"
import { claudeRun, laneModel } from "../dispatch/lib.mjs"

export const WRAPPER = path.join(os.homedir(), ".claude/bin/kun-claude.sh")
const READ_ONLY = "Read,Grep,Glob"

/**
 * o: { prompt, job, lane, turns, minutes, model?, json?, dirs?, mode?, readOnly?, env? }. readOnly: Read, Grep and Glob, no MCP.
 * -> { cmd, args, env, input?, timeout }
 */
export function claudeCall(o, { platform = process.platform, engine = {}, env = process.env } = {}) {
  if (platform === "win32") {
    const row = laneModel(o.lane, engine)
    const s = claudeRun(o.prompt, { model: o.model || row.model, effort: o.model ? undefined : row.effort, turns: o.turns, minutes: o.minutes, job: o.job, dirs: o.dirs || [], json: !!o.json, ...(o.readOnly ? { tools: READ_ONLY } : {}) })
    // the outer limit is the later one: claude-run stops the whole tree itself, a kill from here reaches only node
    return { cmd: s.cmd, args: s.args, input: s.input, env: { ...env, ...s.env }, timeout: (o.minutes + 2) * 60000 }
  }
  const args = ["-p", o.prompt, ...(o.json ? ["--output-format", "json"] : []), ...(o.model ? ["--model", o.model] : []), ...(o.readOnly ? ["--tools", READ_ONLY, "--strict-mcp-config"] : []), "--max-turns", String(o.turns), ...(o.readOnly ? [] : ["--permission-mode", o.mode || "auto"]), ...(o.dirs || []).flatMap((d) => ["--add-dir", d])]
  return { cmd: WRAPPER, args, env: { ...env, KUN_JOB: o.job, KUN_LANE: o.lane, KUN_MANDATE: "1", ...o.env }, timeout: o.minutes * 60000 }
}
