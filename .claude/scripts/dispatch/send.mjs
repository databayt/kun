#!/usr/bin/env node
// kun dispatch "<brief>" --to codex [--machine x] [--repo hogwarts] [--in databayt/hogwarts] [--private] [--lane build] [--cwd dir] [--timeout 30] [--model m]
//              [--scope a,b --check "cmd"]   proved work on the free pool (--to fcc is then the default): a patch comes back for review
// The issue lives in the repo where the work happens: --private = the private repo, --in = that repo, a known databayt
// --repo name = that repo, anything else = databayt/kun.
import { realGh, ensureLabels, buildBody, billingGuard, issueHome, loadEngine, PRIVATE_LABEL, proofGuard } from "./lib.mjs";
import { refusePublic } from "../lib/public-guard.mjs";
import { dataOpen } from "../lib/data-policy.mjs";

const BOOL = new Set(["private"]);
export function parseArgs(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) { const k = a.slice(2); o[k] = BOOL.has(k) ? true : argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true; } else o._.push(a);
  }
  return o;
}

export function send(argv, gh = realGh, { engine = loadEngine(), known } = {}) {
  const o = parseArgs(argv);
  const brief = o._.join(" ").trim();
  if (!brief) throw new Error('usage: kun dispatch "<brief>" --to <claude|codex|opencode|agy|hermes|fcc|web|chatgpt|deepseek|glm|gemini|any> [--machine <login>] [--repo r] [--in databayt/r] [--private] [--lane l] [--timeout min] [--model m] [--scope a,b --check "cmd"]');
  const priv = !!o.private;
  const to = o.to && o.to !== true ? o.to : priv ? "claude" : o.scope || o.check ? "fcc" : "any";
  if (priv && to !== "claude" && !dataOpen()) throw new Error("--private work runs only on claude: other agents never get private data");
  const bad = billingGuard({ model: o.model, lane: o.lane }) || proofGuard({ agent: to, scope: o.scope, check: o.check });
  if (bad) throw new Error(bad);
  const home = issueHome({ repo: o.repo, in: o.in, private: priv }, engine, known);
  const labels = ["dispatch", `to:${to}`];
  if (o.machine) labels.push(`machine:${o.machine}`);
  if (o.lane) labels.push(`lane:${o.lane}`);
  if (priv) labels.push(PRIVATE_LABEL[0]);
  const title = `dispatch(${to}): ${brief.split("\n")[0].slice(0, 70)}`;
  // --in without --repo: the run happens in that repo's folder, not in the kun checkout
  const where = o.repo || o.cwd ? o.repo : o.in && o.in !== true ? o.in.split("/")[1] : undefined;
  const body = buildBody(brief, { repo: where, cwd: o.cwd, timeout_min: o.timeout, model: o.model, scope: o.scope, check: o.check });
  // A public issue must carry nothing private: refuse before anything is created, labels included.
  if (home !== engine?.dispatch?.private_repo) { const why = refusePublic({ title, body }); if (why) throw new Error(`refused: ${why}`); }
  if (o.scope && /\n/.test(`${o.scope}${o.check}`)) throw new Error("--scope and --check are one line each");
  ensureLabels(gh, [...labels.slice(1).map((n) => [n, "1d76db", "dispatch routing"]), ...(priv ? [PRIVATE_LABEL] : [])], home);
  return gh(["issue", "create", "--repo", home, "--title", title, "--body", body, ...labels.flatMap((l) => ["--label", l])]).trim();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try { console.log(send(process.argv.slice(2))); } catch (e) { console.error(e.message); process.exit(1); }
}
