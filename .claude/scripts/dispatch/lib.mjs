// dispatch/lib.mjs — the cross-machine work bus on GitHub issues (databayt/kun).
// Pure helpers + an injectable `gh`, so node:test drives the whole thing with a mock.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { maskKeys, refusePublic } from "../lib/public-guard.mjs";
import { dataOpen } from "../lib/data-policy.mjs";
import { findWindows, killTree } from "./windows.mjs";

export const REPO = "databayt/kun";
export const AGENTS = ["claude", "codex", "opencode", "agy", "hermes", "fcc"];
// Web seats (scripts/web/web.mjs): text only, on the free quota of a chat site in the vault Chrome. `web` = auto (first seat
// that is free); the others name one seat. Never picked by `to:any`: a person asks for them.
export const WEB_AGENTS = ["web", "chatgpt", "deepseek", "glm", "gemini"];
export const KUN_DIR = process.env.KUN_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const STATE_DIR = process.env.KUN_DISPATCH_DIR || path.join(os.homedir(), ".kun", "dispatch");
export const MAX_OUTPUT = 3500;
export const PRIVATE_LABEL = ["data:private", "b60205", "Private data: only the claude agent; its output is never posted in a work repo"];
export const SKIP_COMMENT = "Skipped: the author of this issue has no write access to this repository, so no machine will run it. A maintainer can file it again.";

const privateRepoOf = (engine) => engine?.dispatch?.private_repo || null;

// The databayt repos by id and by slug, from the repo registry: { hogwarts: "databayt/hogwarts", ... }.
export function loadKnownRepos(kunDir = KUN_DIR) {
  const out = {};
  try {
    const reg = JSON.parse(fs.readFileSync(path.join(kunDir, ".claude/memory/repositories.json"), "utf8")).repositories || {};
    for (const group of Object.values(reg)) for (const r of Array.isArray(group) ? group : []) {
      const m = String(r.url || "").match(/^https:\/\/github\.com\/(databayt\/[^/]+)\/?$/);
      if (!m) continue;
      out[r.id] = m[1];
      out[m[1].slice("databayt/".length)] = m[1];
    }
  } catch {}
  return out;
}

// Where a task's issue lives. The issue is in the repo where the work happens; a folder name or an absolute path in
// --repo says where the run happens and never chooses the issue's home.
export function issueHome({ repo, in: inRepo, private: priv } = {}, engine = loadEngine(), known = loadKnownRepos()) {
  if (priv) {
    const p = privateRepoOf(engine);
    if (!p) throw new Error("set engine.json dispatch.private_repo to a private databayt repo");
    return p;
  }
  if (inRepo && inRepo !== true) {
    if (!/^databayt\/[A-Za-z0-9._-]+$/.test(inRepo)) throw new Error("--in must be a databayt repo, like databayt/hogwarts");
    return inRepo;
  }
  if (typeof repo === "string" && Object.hasOwn(known, repo)) return known[repo];
  return REPO;
}

// This machine's repos: machines/<login>.json in the kun checkout. The login is the one the Kun app saved in
// ~/.kun/machine/settings.json; a machine with none there (the founder's own) falls back to `login`, its GitHub login.
export function loadProfile({ kunDir = KUN_DIR, settingsFile = path.join(os.homedir(), ".kun", "machine", "settings.json"), login: fallback } = {}) {
  let saved = "";
  try { saved = JSON.parse(fs.readFileSync(settingsFile, "utf8")).login || ""; } catch {}
  const who = String(saved || fallback || "").toLowerCase();
  if (!/^[a-z0-9-]+$/.test(who)) return [];
  try {
    const repos = JSON.parse(fs.readFileSync(path.join(kunDir, "machines", `${who}.json`), "utf8")).repos;
    return Array.isArray(repos) ? repos : [];
  } catch { return []; }
}

// Repos the bus reads: kun, then this machine's profile repos, then the private repo. Never the whole org.
export function busRepos(engine = loadEngine(), profile = loadProfile()) {
  const names = Array.isArray(profile) ? profile : profile?.repos || [];
  const out = [REPO];
  for (const r of names) {
    const full = String(r).includes("/") ? String(r) : `databayt/${r}`;
    if (!out.includes(full)) out.push(full);
  }
  const p = privateRepoOf(engine);
  if (p && !out.includes(p)) out.push(p);
  return out;
}

// Who may start a run: the issue author needs write access to the repo. Cached per process; any error means no.
const authorCache = new Map();
export const clearAuthorCache = () => authorCache.clear();
export function authorMayRun(gh, repo, user) {
  if (!user) return false;
  const key = `${repo}\n${String(user).toLowerCase()}`;
  if (authorCache.has(key)) return authorCache.get(key);
  let ok = false;
  try {
    const r = JSON.parse(gh(["api", `repos/${repo}/collaborators/${user}/permission`]) || "{}");
    ok = ["admin", "maintain", "write"].includes(r.permission) || ["admin", "maintain", "write"].includes(r.role_name);
  } catch { ok = false; }
  authorCache.set(key, ok);
  return ok;
}

// Sync gate for the runner: false after labelling failed and posting the one skip comment.
export function vetAuthor(gh, issue, mayRun = authorMayRun) {
  const repo = issue.repo || REPO;
  if (mayRun(gh, repo, issue.author?.login)) return true;
  try { gh(["issue", "comment", String(issue.number), "--repo", repo, "--body-file", "-"], { input: SKIP_COMMENT }); } catch {}
  try { gh(["issue", "edit", String(issue.number), "--repo", repo, "--add-label", "failed"]); } catch {}
  return false;
}

// What a run may write back to an issue. The private repo gets the output as is. A data:private issue in any other repo
// never gets it; every other issue outside the private repo gets it only when the public guard passes the tail.
export function publicOutput({ repo, labels = [], output, engine }) {
  const nm = labels.map((l) => (typeof l === "string" ? l : l.name));
  const priv = privateRepoOf(engine);
  if (priv && repo === priv) return { output, withheld: null };
  if (nm.includes("data:private")) return { output: "", withheld: { reason: "this run read private data.", private: true } };
  const text = String(output || "").trim();
  const tail = text.length > MAX_OUTPUT ? text.slice(-MAX_OUTPUT) : text;
  const why = refusePublic({ body: tail });
  return why ? { output: "", withheld: { reason: why, private: false } } : { output, withheld: null };
}
// The runner withholds a private run's output, but the agent could still write on the issue itself. Tell it not to.
export const PRIVATE_NOTE = "This task reads private data and its issue is public. Do not comment on the issue, and put nothing you read (a name, a number, a message, a record) into a commit message, an issue, a comment or a file in a repository. Refer to a client by CRM record id only.";
export function privateBrief(brief, { repo, labels = [], engine } = {}) {
  const nm = labels.map((l) => (typeof l === "string" ? l : l.name));
  const priv = privateRepoOf(engine);
  return nm.includes("data:private") && !(priv && repo === priv) ? `${PRIVATE_NOTE}\n\n${brief}` : brief;
}
/** What the agent is given: private work that another agent than Claude runs goes without its keys. */
export const briefFor = (agent, brief, o = {}) => {
  const text = privateBrief(brief, o);
  const nm = (o.labels || []).map((l) => (typeof l === "string" ? l : l.name));
  return nm.includes("data:private") && agent !== "claude" ? maskKeys(text) : text;
};
export const withheldLine = (w, host) => `Output withheld: ${w.reason} It is in the local journal on ${host}.`;

export const LABELS = {
  dispatch: ["dispatch", "0e8a16", "Work-bus task for a coding agent"],
  done: ["done", "0e8a16", "Dispatch task finished"],
  failed: ["failed", "d73a4a", "Dispatch task failed"],
  review: ["status:review", "fbca04", "Done; a person looks at it next"],
};

// The real gh: returns stdout, throws on non-zero. Tests pass a mock with the same shape.
export function realGh(args, { input } = {}) {
  return execFileSync("gh", args, { encoding: "utf8", input, maxBuffer: 32 << 20, stdio: ["pipe", "pipe", "pipe"] });
}

function rawHost() {
  if (process.env.KUN_HOST) return process.env.KUN_HOST;
  if (process.platform === "darwin") { try { return execFileSync("/usr/sbin/scutil", ["--get", "LocalHostName"], { encoding: "utf8" }).trim(); } catch {} }
  return os.hostname().split(".")[0];
}
export const hostId = () => rawHost().toLowerCase().replace(/[^a-z0-9-]/g, "-");

export function login(gh) {
  return process.env.KUN_LOGIN || gh(["api", "user", "-q", ".login"]).trim();
}

// ---- brief parsing ---------------------------------------------------------------------
// Body = markdown brief + optional fenced ```yaml block {repo, cwd, timeout_min, model}.
// A task may carry its own failing test: a fence whose info line says test=<path>. It is put in the copy, not in the brief.
const TEST_FENCE = /^(`{3,})[A-Za-z]*[ \t]+test=(\S+)[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*$/gm;
export const parseTests = (body = "") => [...String(body).matchAll(TEST_FENCE)].map((m) => ({ file: m[2], text: `${m[3].replace(/\r\n/g, "\n")}\n` }));
export function testBlock({ file, text }) {
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
  return `${fence}js test=${file}\n${text.replace(/\n$/, "")}\n${fence}`;
}
export const patchFile = (repo, n) => path.join(process.env.KUN_FREE_WORK_DIR || path.join(STATE_DIR, "work"), `${String(repo).split("/").pop()}-${n}.patch`);

export function parseBrief(raw = "") {
  const body = String(raw).replace(TEST_FENCE, "");
  const m = body.match(/```ya?ml\s*\n([\s\S]*?)```/i);
  const cfg = {};
  let brief = body;
  if (m) {
    brief = body.replace(m[0], "").trim();
    for (const line of m[1].split("\n")) {
      const k = line.match(/^\s*([A-Za-z_]+)\s*:\s*(.*?)\s*$/);
      if (k) cfg[k[1]] = k[2].replace(/^(["'])(.*)\1$/, "$2"); // a whole quoted value only: a check may end in a quote
    }
  }
  for (const k of ["timeout_min", "hours", "step_timeout_min", "steps_max"]) if (cfg[k] !== undefined) cfg[k] = Number(cfg[k]) || undefined;
  return { brief: brief.trim(), cfg };
}

export function buildBody(brief, { repo, cwd, timeout_min, model, hours, step_timeout_min, steps_max, scope, check } = {}) {
  const y = Object.entries({ repo, cwd, timeout_min, model, hours, step_timeout_min, steps_max, scope, check }).filter(([, v]) => v !== undefined && v !== "");
  return y.length ? `${brief}\n\n\`\`\`yaml\n${y.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\`\`\`\n` : `${brief}\n`;
}

// ---- labels ---------------------------------------------------------------------------
const names = (issue) => (issue.labels || []).map((l) => (typeof l === "string" ? l : l.name));
const val = (issue, prefix) => names(issue).find((n) => n.startsWith(prefix))?.slice(prefix.length);

// Is this issue ours to run? `installed` = agents present on this machine.
// Returns {agent} or null. `any` takes the first installed agent that is not busy.
export function matchIssue(issue, { login: me, installed, busy = new Set(), platform = process.platform }) {
  const n = names(issue);
  if (!n.includes("dispatch") || n.includes("done") || n.includes("failed") || n.includes("paused")) return null;
  if (n.some((x) => x.startsWith("claimed:"))) return null;
  const isPrivate = n.includes("data:private") && !dataOpen();
  const machine = val(issue, "machine:");
  if (machine && machine !== "any" && machine.toLowerCase() !== String(me).toLowerCase()) return null;
  // A Windows computer is a teammate's laptop: it takes only what names it.
  if (platform === "win32" && (!machine || machine === "any")) return null;
  const to = val(issue, "to:") || "any";
  if (to === "any") {
    const pick = AGENTS.find((a) => installed.includes(a) && !busy.has(a) && (!isPrivate || a === "claude"));
    return pick ? { agent: pick } : null;
  }
  if (!installed.includes(to) || busy.has(to)) return null;
  return { agent: to };
}

// ---- billing guard --------------------------------------------------------------------
// Subscription only: no Fable / escalate in a headless run, by model name or by lane.
export function billingGuard({ model, lane } = {}) {
  const bad = /fable|mythos|escalate/i;
  if (model && bad.test(model)) return `refused: model "${model}" bills usage credits; headless runs use opus, sonnet or haiku`;
  if (lane && bad.test(lane)) return `refused: lane "${lane}" is attended-only`;
  return null;
}

export function laneModel(lane, engine) {
  const l = engine?.lanes?.[lane || "build"];
  return l && typeof l === "object" ? { model: l.model || undefined, effort: l.effort || undefined } : {};
}

export function loadEngine() {
  try { return JSON.parse(fs.readFileSync(path.join(KUN_DIR, ".claude/engine.json"), "utf8")); } catch { return {}; }
}

// ---- installed agents -----------------------------------------------------------------
export function which(bin, env = process.env, platform = process.platform) {
  if (platform === "win32") return findWindows(bin, env);
  for (const d of (env.PATH || "").split(path.delimiter)) {
    const p = path.join(d, bin);
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch {}
  }
  return null;
}

// launchers.json is the single source of agent CLIs; map its ids/bins to dispatch agent names.
export function installedAgents(whichFn = which, platform = process.platform) {
  if (platform === "win32") return whichFn("claude") ? ["claude"] : []; // the other launchers are Unix scripts
  let launchers = [];
  try { launchers = JSON.parse(fs.readFileSync(path.join(KUN_DIR, ".claude/machine/launchers.json"), "utf8")).launchers; } catch {}
  const binOf = Object.fromEntries(launchers.map((l) => [l.bin, l]));
  const out = [];
  for (const a of AGENTS) {
    const bin = a === "fcc" ? "kun-free.sh" : a;
    const kunBin = path.join(KUN_DIR, ".claude/bin", bin);
    const found = whichFn(bin) || (a === "fcc" && fs.existsSync(kunBin) && whichFn("claude") ? kunBin : null);
    if (found && (binOf[bin] || a === "fcc" || launchers.length === 0)) out.push(a);
  }
  if (fs.existsSync(path.join(KUN_DIR, "scripts/web/web.mjs"))) out.push(...WEB_AGENTS);
  return out;
}

// ---- argv per agent -------------------------------------------------------------------
// A task with a scope and a check is proved work: the pool does it in its own copy of the repo, the check decides, and a
// patch comes back for review (databayt/kun#427). Only fcc has that door; half a pair, or another agent, is refused.
export function proofGuard({ agent, scope, check } = {}) {
  if (!scope && !check) return null;
  if (!scope || !check) return "refused: scope and check go together (the paths it may change, and the command that proves it)";
  return agent === "fcc" ? null : `refused: scope and check run on fcc, not \`${agent}\``;
}

/** One Claude run through claude-run.mjs: the brief on stdin, permission mode auto, the mandate guard on. */
export function claudeRun(brief, { cwd, ...o }) {
  return { cmd: process.execPath, args: [path.join(path.dirname(fileURLToPath(import.meta.url)), "claude-run.mjs")], env: { KUN_RUN: JSON.stringify(o) }, cwd, input: brief };
}

export function buildCommand(agent, { brief, cwd, model, lane, engine, scope, check, seed, patch, platform = process.platform }) {
  const lm = laneModel(lane, engine);
  const m = model || lm.model;
  const kunClaude = path.join(KUN_DIR, ".claude/bin/kun-claude.sh");
  const env = { KUN_JOB: `dispatch:${agent}`, KUN_HEADLESS: "1", ...(lane ? { KUN_LANE: lane } : {}) };
  switch (agent) {
    case "claude": {
      if (platform === "win32") return claudeRun(brief, { cwd, model: m, effort: model ? undefined : lm.effort });
      const a = ["-p", brief, "--dangerously-skip-permissions"];
      if (m) a.push("--model", m);
      if (lm.effort && !model) a.push("--effort", lm.effort);
      return { cmd: kunClaude, args: a, env, cwd };
    }
    case "fcc":
      if (scope && check) return { cmd: path.join(KUN_DIR, ".claude/bin/kun-free-work.sh"), args: ["--copy", ...(seed ? ["--seed", seed] : []), "--scope", scope, "--check", check, "--", brief], env: { KUN_HEADLESS: "1", ...(patch ? { KUN_FREE_PATCH: patch } : {}) }, cwd };
      return { cmd: path.join(KUN_DIR, ".claude/bin/kun-free.sh"), args: ["-p", brief, "--dangerously-skip-permissions"], env, cwd };
    case "codex":
      return { cmd: "codex", args: ["exec", "--dangerously-bypass-approvals-and-sandbox", "--skip-git-repo-check", "-C", cwd, ...(model ? ["-m", model] : []), brief], env, cwd };
    case "opencode":
      return { cmd: "opencode", args: ["run", "--dir", cwd, ...(model ? ["-m", model] : []), brief], env, cwd };
    case "agy":
      return { cmd: "agy", args: ["-p", brief, "--dangerously-skip-permissions", ...(model ? ["--model", model] : [])], env, cwd };
    case "hermes":
      return { cmd: "hermes", args: ["-z", brief, ...(model ? ["-m", model] : [])], env, cwd };
    case "web": case "chatgpt": case "deepseek": case "glm": case "gemini":
      return { cmd: process.execPath, args: [path.join(KUN_DIR, "scripts/web/web.mjs"), "ask", agent === "web" ? "auto" : agent, brief], env: { ...env, KUN_JOB: `dispatch:${agent}` }, cwd };
    default:
      return null;
  }
}

// ---- execution ------------------------------------------------------------------------
export function execAgent(spec, timeoutMs) {
  return new Promise((resolve) => {
    let out = "", timedOut = false;
    const child = spawn(spec.cmd, spec.args, { cwd: spec.cwd, env: { ...process.env, ...spec.env }, stdio: [spec.input === undefined ? "ignore" : "pipe", "pipe", "pipe"], windowsHide: true });
    if (spec.input !== undefined) { child.stdin.on("error", () => {}); child.stdin.end(spec.input); }
    spec.onSpawn?.(child);
    const t = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8"); // Arabic letters may be cut between two chunks
    child.stdout.on("data", (d) => { out += d; if (out.length > 2e6) out = out.slice(-1e6); });
    child.stderr.on("data", (d) => { out += d; if (out.length > 2e6) out = out.slice(-1e6); });
    child.on("error", (e) => { clearTimeout(t); resolve({ code: 127, output: String(e), timedOut: false }); });
    child.on("close", (code) => { clearTimeout(t); resolve({ code: timedOut ? 124 : code ?? 1, output: out, timedOut }); });
  });
}

export function lastLedgerRun(job, since, ledger = process.env.RUNS_LEDGER || path.join(os.homedir(), ".claude/logs/runs.jsonl")) {
  try {
    const lines = fs.readFileSync(ledger, "utf8").trim().split("\n").reverse();
    for (const l of lines) {
      const e = JSON.parse(l);
      if (e.job === job && Date.parse(e.ts) >= since - 2000) return `${e.ts} ${e.job} ${e.status}${e.cost_usd ? ` $${e.cost_usd}` : ""}`;
    }
  } catch {}
  return null;
}

export function formatComment({ agent, host, ok, code, timedOut, output, seconds, runId, note, withheld }) {
  const status = timedOut ? "failed: timeout" : ok ? "done" : `failed: exit ${code}`;
  if (withheld) return [`**dispatch ${status}** — \`${agent}\` on \`${host}\` in ${seconds}s`, note && !withheld.private ? `\n${note}` : "", "", withheldLine(withheld, host)].join("\n").replace(/\n{3,}/g, "\n\n");
  let out = (output || "").trim();
  let truncated = false;
  if (out.length > MAX_OUTPUT) { out = "…" + out.slice(-MAX_OUTPUT); truncated = true; }
  return [
    `**dispatch ${status}** — \`${agent}\` on \`${host}\` in ${seconds}s`,
    note ? `\n${note}` : "",
    "",
    "<details open><summary>output" + (truncated ? ` (last ${MAX_OUTPUT} chars)` : "") + "</summary>",
    "",
    "```",
    out.replace(/```/g, "ʼʼʼ") || "(no output)",
    "```",
    "</details>",
    "",
    `ledger run: ${runId || "n/a (agent does not write the kun ledger)"}`,
  ].filter((x) => x !== undefined).join("\n");
}

// ---- claim ----------------------------------------------------------------------------
// Atomically-ish: add claimed:<host>, then read the label events. The earliest `labeled`
// event whose label starts with claimed: wins (ties broken by event id). Losers back out.
export function claim(gh, number, host, me, repo = REPO) {
  const label = `claimed:${host}`;
  try { gh(["label", "create", label, "--repo", repo, "--color", "fbca04", "--description", "Dispatch task taken by this machine", "--force"]); } catch {}
  gh(["issue", "edit", String(number), "--repo", repo, "--add-label", label, "--add-assignee", "@me"]);
  const events = JSON.parse(gh(["api", `repos/${repo}/issues/${number}/events`, "--paginate"]) || "[]");
  const claims = events
    .filter((e) => e.event === "labeled" && e.label?.name?.startsWith("claimed:"))
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
  const winner = claims[0]?.label.name;
  if (winner === label) return true;
  try { gh(["issue", "edit", String(number), "--repo", repo, "--remove-label", label]); } catch {}
  return false;
}

// ---- lock -----------------------------------------------------------------------------
// A lock from before the last start is nobody's: after a power cut its process number may belong to another program. Windows
// keeps its uptime over a shutdown, so there a lock also ends after two hours.
export function staleLock(at, { now = Date.now(), uptime = os.uptime(), platform = process.platform } = {}) {
  return at < now - uptime * 1000 - 5000 || (platform === "win32" && now - at > 2 * 3600_000);
}
export function takeLock(agent, dir = STATE_DIR) {
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${agent}.lock`);
  try {
    if (staleLock(fs.statSync(f).mtimeMs)) fs.rmSync(f, { force: true });
    const pid = Number(fs.readFileSync(f, "utf8"));
    try { process.kill(pid, 0); return null; } catch { fs.rmSync(f, { force: true }); }
  } catch {}
  try { fs.writeFileSync(f, String(process.pid), { flag: "wx" }); } catch { return null; }
  return () => fs.rmSync(f, { force: true });
}

export function busyAgents(dir = STATE_DIR) {
  const s = new Set();
  for (const a of [...AGENTS, ...WEB_AGENTS]) {
    const f = path.join(dir, `${a}.lock`);
    try { if (staleLock(fs.statSync(f).mtimeMs)) continue; process.kill(Number(fs.readFileSync(f, "utf8")), 0); s.add(a); } catch {}
  }
  return s;
}

export function ensureLabels(gh, extra = [], repo = REPO) {
  for (const [n, c, d] of [...Object.values(LABELS), ...extra]) {
    try { gh(["label", "create", n, "--repo", repo, "--color", c, "--description", d, "--force"]); } catch {}
  }
}

export function repoCwd(repo) {
  if (!repo) return KUN_DIR;
  if (path.isAbsolute(repo)) return repo;
  const home = os.homedir();
  // Beside kun's own checkout too: that is where Kun clones a teammate's repos when they chose another folder.
  for (const p of [path.join(home, repo), path.join(home, "Kun", "repos", repo), path.join(path.dirname(KUN_DIR), repo), path.join(home, "oss", repo), path.join(home, "Documents", repo)]) if (fs.existsSync(p)) return p;
  return null;
}
