// credit.mjs — what is left in the token pool today, and what free runs bought (databayt/kun#427).
//
//   node credit.mjs            print it for a person (`lane credit`)
//   node credit.mjs --json     the same as JSON
//
// Pure functions: credit({harvest, runs, now}) and format(c).
// Free tiers are keyless, free and free-capped; connected and direct-ok count as usable.
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DAY = 86400e3;
const WEEK = 7 * DAY;

const STATE_HARVEST = join(homedir(), ".claude", "state", "harvest.json");
const LOGS_RUNS = join(homedir(), ".claude", "logs", "runs.jsonl");

export function credit({ harvest, runs = [], now = Date.now() } = {}) {
  const emptyRes = {
    open: false,
    sources: [],
    day: { runs: 0, ok: 0, proven: 0, tokens: 0, cost_usd: 0 },
    week: { runs: 0, ok: 0, proven: 0, tokens: 0, cost_usd: 0 },
  };

  if (!harvest || typeof harvest !== "object") {
    return emptyRes;
  }

  const gatewayOk = harvest.gateway?.status === "ok";
  const providers = Array.isArray(harvest.providers) ? harvest.providers : [];

  // Free tiers are keyless, free and free-capped
  const freeTiers = new Set(["keyless", "free", "free-capped"]);
  const freeProviders = providers.filter((p) => freeTiers.has(p.tier));

  let anyUsable = false;
  const sources = [];

  for (const p of freeProviders) {
    const status = p.status;
    const spent = p.quota?.remaining === 0;
    const usable = !spent && (status === "connected" || status === "direct-ok");
    if (usable) anyUsable = true;

    const sourceEntry = {
      id: p.id,
      usable,
      left: null,
    };

    if (p.quota && typeof p.quota === "object") {
      const { remaining, limit, unit } = p.quota;
      if (remaining !== undefined || limit !== undefined) {
        sourceEntry.left = {};
        if (remaining !== undefined) sourceEntry.left.remaining = remaining;
        if (limit !== undefined) sourceEntry.left.limit = limit;
        if (unit !== undefined) sourceEntry.left.unit = unit;
      }
    }

    if (!usable) {
      sourceEntry.why = spent ? "spent for today" : status;
    }

    sources.push(sourceEntry);
  }

  const open = Boolean(gatewayOk && anyUsable);

  // Bought: free runs only (lane === "free"), last 24 hours and last 7 days
  const validRuns = Array.isArray(runs) ? runs : [];
  const freeRuns = validRuns.filter((r) => r && r.lane === "free" && typeof r.ts === "string");

  const calcWindow = (durationMs) => {
    let rCount = 0;
    let okCount = 0;
    let provenCount = 0;
    let tokensSum = 0;
    let costSum = 0;

    for (const r of freeRuns) {
      const t = Date.parse(r.ts);
      if (isNaN(t) || t < now - durationMs || t > now) continue;
      rCount++;
      if (r.status === "ok") okCount++;
      if (r.check === "pass") provenCount++;
      tokensSum += Number(r.tokens || 0);
      costSum += Number(r.cost_usd || 0);
    }

    return {
      runs: rCount,
      ok: okCount,
      proven: provenCount,
      tokens: tokensSum,
      cost_usd: costSum,
    };
  };

  const day = calcWindow(DAY);
  const week = calcWindow(WEEK);

  return {
    open,
    sources,
    day,
    week,
  };
}

export function format(c) {
  if (!c || typeof c !== "object") return "credit: closed";
  const num = (n) => (typeof n === "number" && !isNaN(n) ? n.toLocaleString("en-US") : n);
  const lines = [];
  lines.push(`credit: ${c.open ? "open" : "closed"}`);
  lines.push("sources:");
  for (const s of (c.sources || [])) {
    let detail = "";
    if (s.usable) {
      if (s.left && (s.left.remaining !== undefined || s.left.limit !== undefined)) {
        const rem = s.left.remaining !== undefined ? num(s.left.remaining) : "?";
        const lim = s.left.limit !== undefined ? num(s.left.limit) : "?";
        const unit = s.left.unit || "requests";
        detail = `${rem} of ${lim} ${unit} left`;
      } else {
        detail = "no daily meter";
      }
    } else {
      detail = s.why || "not usable";
    }
    lines.push(`  ${s.id}  ${detail}`);
  }
  const d = c.day || {};
  const w = c.week || {};
  lines.push(`24 h: ${d.runs || 0} runs, ${d.ok || 0} ok, ${d.proven || 0} proven, ${num(d.tokens || 0)} tokens, \$${d.cost_usd || 0}`);
  lines.push(`7 days: ${w.runs || 0} runs, ${w.ok || 0} ok, ${w.proven || 0} proven, ${num(w.tokens || 0)} tokens, \$${w.cost_usd || 0}`);
  return lines.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let harvest = null;
  try {
    if (existsSync(STATE_HARVEST)) {
      harvest = JSON.parse(readFileSync(STATE_HARVEST, "utf8"));
    }
  } catch {}

  let runs = [];
  try {
    if (existsSync(LOGS_RUNS)) {
      const content = readFileSync(LOGS_RUNS, "utf8");
      for (const line of content.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          runs.push(JSON.parse(trimmed));
        } catch {}
      }
    }
  } catch {}

  const c = credit({ harvest, runs });
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(c, null, 2));
  } else {
    console.log(format(c));
  }
}
