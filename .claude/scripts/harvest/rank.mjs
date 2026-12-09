#!/usr/bin/env node
// rank.mjs — the order of a class's members, by evidence, and the bench file that feeds it.
//
//   node rank.mjs record <provider/model> <1|0> <seconds>   store one tool-task result (lane test --model)
//
// Order: free, free-capped, then rows marked `last` (Cloudflare: the only one that can bill),
// then paid (only enabled rows, only classes with paid:true). Inside a tier: models whose bench
// passed, fastest first; then unbenched ones in catalog order; a failed bench goes to the end of
// its tier. Never ranked on success rate: later members are only reached after earlier ones fail,
// so their numbers describe the failures, not the model (Gemma 31B showed 0/242 that way).
// A dead model (ledger `dead`) is dropped — but a class is never emptied by it. A provider's
// "use this slug instead" is never followed: it names the paid version.
// Bench file ~/.claude/state/pool-bench.json: { "<provider>/<model>": { ok, seconds, at } }.
// Env KUN_POOL_BENCH overrides the path (tests). A result older than 14 days counts as unbenched.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const benchPath = () => process.env.KUN_POOL_BENCH || join(homedir(), ".claude", "state", "pool-bench.json");
const FRESH_MS = 14 * 86400e3;

export function readBench(path = benchPath()) {
  try {
    const j = JSON.parse(readFileSync(path, "utf8"));
    return j && typeof j === "object" ? j : {};
  } catch {
    return {};
  }
}

export function recordBench(id, ok, seconds, { path = benchPath(), now = Date.now() } = {}) {
  const b = readBench(path);
  b[id] = { ok: !!ok, seconds: Number(seconds), at: new Date(now).toISOString() };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(b, null, 2) + "\n");
  return b[id];
}

export const tierOf = (p) => (p.tier === "paid" ? 3 : p.last ? 2 : p.tier === "free-capped" ? 1 : 0);

// providers: the catalog rows (enabled, connected ones only — the caller filters).
// dead: Set of "<omniroute provider>/<model>". → ["<omniroute provider>/<model>", …]
export function orderMembers(providers, spec, { bench = {}, dead = new Set(), now = Date.now() } = {}) {
  const rows = [];
  let n = 0;
  for (const p of providers) {
    if (p.tier === "paid" && !spec.paid) continue;
    for (const m of p.roles?.[spec.role] || []) {
      const id = `${p.omniroute}/${m}`;
      if (rows.some((r) => r.id === id)) continue;
      const b = bench[id];
      const fresh = b && now - Date.parse(b.at) <= FRESH_MS;
      rows.push({ id, tier: tierOf(p), grade: !fresh ? 1 : b.ok ? 0 : 2, seconds: fresh && b.ok ? b.seconds : 0, n: n++ });
    }
  }
  const sorted = [...rows].sort((a, b) => a.tier - b.tier || a.grade - b.grade || (a.grade === 0 ? a.seconds - b.seconds : 0) || a.n - b.n);
  const live = sorted.filter((r) => !dead.has(r.id));
  return (live.length ? live : sorted).map((r) => r.id);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, id, ok, sec] = process.argv.slice(2);
  if (cmd === "record" && id) console.log(JSON.stringify(recordBench(id, ok === "1", sec)));
  else {
    console.error("usage: rank.mjs record <provider/model> <1|0> <seconds>");
    process.exit(64);
  }
}
