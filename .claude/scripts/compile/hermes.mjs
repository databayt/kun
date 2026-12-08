// hermes — chat gateway (~/.hermes). Compiles ONLY the non-secret parts: SOUL.md (from .claude/hermes/SOUL.md
// + org-memory pointer) and cron jobs (.claude/hermes/jobs.json, merged by job name into cron/jobs.json).
// config.yaml, auth.json, channels, platform tokens are never read for writing. Index runs hermes as a
// dry-run unless `--only hermes --write`.
import { join } from "node:path";
import { MEMORY_POINTER, Plan, agentHome, loadMcp, read, readManifest, target } from "./lib.mjs";

export const transforms = { "soul-md": 1, "cron-jobs-merge": 1 };

export function mergeJobs(cur, ours, prevNames = []) {
  const jobs = Array.isArray(cur?.jobs) ? [...cur.jobs] : [];
  const names = new Set(ours.map((j) => j.name));
  const kept = jobs.filter((j) => !(prevNames.includes(j.name) && !names.has(j.name)));
  for (const j of ours) {
    const i = kept.findIndex((x) => x.name === j.name);
    if (i >= 0) kept[i] = { ...kept[i], ...j }; else kept.push(j);
  }
  return { ...(cur || {}), jobs: kept };
}

export function plan(ctx) {
  const p = new Plan("hermes");
  const soul = read(join(ctx.kun, ".claude/hermes/SOUL.md"));
  if (soul) p.file(target(ctx, "hermes", "soul").path, `${soul.replace(/\s+$/, "")}\n\n${MEMORY_POINTER}\n`);
  else p.notice("hermes: .claude/hermes/SOUL.md does not exist yet — SOUL.md skipped");
  const jobsSrc = read(join(ctx.kun, ".claude/hermes/jobs.json"));
  if (jobsSrc) {
    const parsed = JSON.parse(jobsSrc);
    const ours = Array.isArray(parsed) ? parsed : parsed.jobs || [];
    const path = target(ctx, "hermes", "cron").path;
    let cur = { jobs: [] };
    try { cur = JSON.parse(read(path) || '{"jobs":[]}'); } catch { p.notice("hermes cron/jobs.json unreadable — left alone"); return p; }
    const merged = mergeJobs(cur, ours, readManifest(ctx, "hermes").meta?.jobs || []);
    p.file(path, JSON.stringify(merged, null, 2) + "\n");
    p.meta = { jobs: ours.map((j) => j.name) };
  } else p.notice("hermes: .claude/hermes/jobs.json absent — cron untouched");
  mcpSeats(ctx, p);
  p.notice("hermes: config.yaml (mcp/skills keys) is not written — it also holds credentials and channels; edit by hand");
  p.skipPrune = true;
  return p;
}

/**
 * The kun-seats server (seats + the chat bus) in Hermes. Hermes keeps its servers in config.yaml, which kun never writes, so
 * this is a `hermes mcp add` run: drift = no `kun-seats:` key under mcp_servers; the fix lets Hermes write its own config.
 * Hermes starts a stdio server with a filtered environment (PATH, HOME, ... only), so KUN_BUS_RUN is passed as an explicit
 * env entry "${KUN_BUS_RUN}", which Hermes fills in from its own environment when it loads the config (unset: the literal
 * stays, and the bus client reads that as "no run behind this call").
 */
export function mcpSeats(ctx, p) {
  const s = loadMcp(ctx).find((x) => x.name === "kun-seats" && x.kind === "stdio");
  if (!s) return;
  const cfg = join(agentHome(ctx, "hermes"), "config.yaml");
  const env = (s.passEnv || []).flatMap((k) => ["--env", `${k}=\${${k}}`]);
  p.run("mcp kun-seats (hermes config.yaml)", () => {
    const text = read(cfg);
    if (text == null) return null; // Hermes is not set up on this machine
    const at = text.search(/^mcp_servers:/m);
    const block = at < 0 ? "" : text.slice(at).split(/\n(?=\S)/)[0]; // the mcp_servers: key and its indented lines
    return /^\s+kun-seats:/m.test(block) ? null : "kun-seats is not in config.yaml mcp_servers";
  }, "hermes", ["mcp", "add", "kun-seats", "--command", s.command, ...env, "--args", ...s.args], { stdio: ["pipe", "inherit", "inherit"], input: "\n" });
}
