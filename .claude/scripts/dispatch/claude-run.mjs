#!/usr/bin/env node
// dispatch/claude-run.mjs — one headless Claude run where kun-claude.sh cannot be trusted: a Windows computer has no
// python3, and without it that script loses its model, cap, park and ledger without saying so. Node only.
//
//   node claude-run.mjs < brief        settings come in KUN_RUN (JSON): { model, effort, turns, job, dirs: [folders], secrets: [names], vars: {name: value}, minutes, tools, json }
//   minutes: stop it and all it started after that long, exit 124 · tools: only these · json: print Claude's own JSON, not its text
//
// The brief comes on stdin: a Windows command line stops at 32,000 characters. Permission mode `auto` with the mandate guard on
// (KUN_MANDATE=1), never bypass: this is somebody else's laptop. Exit 75 = the plan's limit; the task goes back.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findWindows, isMain, killTree, startOf, widenPath, windowsSecret } from "./windows.mjs";

const LIMIT = /hit your [\w -]{0,30}limit|usage limit reached|limit reached[^\n]{0,40}reset|out of extra usage/i;
const PARK_MS = 60 * 60_000;
export const parkFile = (home = os.homedir()) => path.join(home, ".claude", "state", "claude-park", "_plan.json");

/** The plan is used up until then (ms), or 0. */
export function parkedUntil(now = Date.now(), file = parkFile()) {
  try { const until = Number(JSON.parse(fs.readFileSync(file, "utf8")).until) * 1000; return until > now ? until : 0; } catch { return 0; }
}

export function claudeArgs({ model = "sonnet", effort, turns = 40, mcp, dirs = [], tools }) {
  if (/fable|mythos/i.test(model)) throw new Error(`refused: ${model} does not run unattended`);
  return ["-p", "--output-format", "json", "--model", model, ...(effort ? ["--effort", effort] : []), "--max-turns", String(turns), "--permission-mode", "auto", ...(tools ? ["--tools", tools] : []),
    "--settings", '{"advisorModel":"sonnet"}', "--strict-mcp-config", "--mcp-config", mcp, "--disable-slash-commands", ...dirs.flatMap((d) => ["--add-dir", d])];
}

/** What Claude's JSON says. A run that stopped at the plan's limit is not a failure of the task. */
export function readResult(code, stdout, stderr) {
  let r = {};
  try { r = JSON.parse(stdout); if (Array.isArray(r)) r = r.findLast((x) => x.type === "result") || {}; } catch { r = {}; }
  const text = String(r.result || "").trim() || stdout.trim() || stderr.trim();
  const bad = code !== 0 || !!r.is_error || !("result" in r);
  const limited = (bad || (r.num_turns || 0) <= 2) && LIMIT.test(text.slice(-2000));
  return { ok: !bad && !limited, limited, text, raw: r, turns: r.num_turns ?? null, cost: Number(r.total_cost_usd) || 0, denied: (r.permission_denials || []).length };
}

const readAll = async (s) => { let t = ""; s.setEncoding("utf8"); try { for await (const c of s) t += c; } catch { /* a program that never started closes its pipes early */ } return t; };

export async function main({ env = process.env, stdin = process.stdin, platform = process.platform, home = os.homedir(), now = Date.now } = {}) {
  const o = JSON.parse(env.KUN_RUN || "{}");
  widenPath(env, platform);
  if (parkedUntil(now(), parkFile(home))) { console.error("the Claude plan is used up for now"); return 75; }
  const found = platform === "win32" ? findWindows("claude", env) : env.KUN_CLAUDE_REAL || "claude";
  const start = found && (platform === "win32" ? startOf(found) : { cmd: found, args: [] });
  if (!start) { console.error("Claude Code was not found on this computer"); return 127; }
  const mcp = path.join(home, ".claude", ".kun-empty-mcp.json");
  fs.mkdirSync(path.dirname(mcp), { recursive: true });
  if (!fs.existsSync(mcp)) fs.writeFileSync(mcp, '{"mcpServers":{}}\n');
  Object.assign(env, o.vars); // public settings from auto-issues.json; before the lines below, so they cannot undo them
  // On env itself, not a copy: a copied Windows environment can hold both `Path` and `PATH`.
  Object.assign(env, { KUN_JOB: o.job || "dispatch:claude", KUN_HEADLESS: "1", KUN_MANDATE: "1" });
  delete env.KUN_RUN;
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"]) delete env[k]; // the person's own plan, never a paid key
  for (const s of o.secrets || []) if (!env[s]) { const v = windowsSecret(s, { platform }); if (v) env[s] = v; }
  const brief = await readAll(stdin);
  const t0 = now();
  const child = spawn(start.cmd, [...start.args, ...claudeArgs({ ...o, mcp })], { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  for (const s of ["SIGTERM", "SIGINT"]) process.once(s, () => { killTree(child, { platform }); process.exit(143); });
  let late = false;
  const stop = o.minutes && setTimeout(() => { late = true; killTree(child, { platform }); }, o.minutes * 60_000);
  child.stdin.on("error", () => {}); // a claude that ends before it read the brief
  child.stdin.end(brief);
  const [out, err, code] = await Promise.all([readAll(child.stdout), readAll(child.stderr), new Promise((ok) => { child.once("error", () => ok(127)); child.once("close", (c) => ok(c ?? 1)); })]);
  if (stop) clearTimeout(stop);
  const r = readResult(late ? 124 : code, out, err);
  if (r.limited) {
    fs.mkdirSync(path.dirname(parkFile(home)), { recursive: true });
    fs.writeFileSync(parkFile(home), JSON.stringify({ until: (now() + PARK_MS) / 1000, reason: "plan limit", at: now() / 1000, job: env.KUN_JOB }));
  }
  const ledger = path.join(home, ".claude", "logs", "runs.jsonl");
  fs.mkdirSync(path.dirname(ledger), { recursive: true });
  fs.appendFileSync(ledger, JSON.stringify({ ts: new Date(now()).toISOString().replace(/\.\d+Z$/, "Z"), kind: "claude", job: env.KUN_JOB, status: r.ok ? "ok" : "fail", model: o.model || "sonnet", effort: o.effort || "default", cost_usd: r.cost, turns: r.turns, duration_s: Math.round((now() - t0) / 1000), summary: r.ok ? "" : r.limited ? "plan limit" : `claude exit ${code}`, needs_human: false }) + "\n");
  console.log(o.json && "result" in r.raw ? JSON.stringify(r.raw) : r.text);
  if (r.denied && !o.json) console.log(`\n(${r.denied} commands were refused by this computer's rules)`);
  return r.limited ? 75 : r.ok ? 0 : late ? 124 : code || 1;
}

if (isMain(import.meta.url)) main().then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
