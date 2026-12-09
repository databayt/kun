#!/usr/bin/env node
// combos.mjs — build kun's model classes as OmniRoute combos from providers.json.
//
//   node combos.mjs            create or update every combo in providers.json `combos`
//   node combos.mjs --dry-run  print what each combo would hold, write nothing
//
// A combo is one class of work (code, fast, vision, long, thrifty). Its members are the
// `roles[<role>]` models of every enabled provider that is CONNECTED in OmniRoute. Strategy
// `priority`: the first healthy member serves; when it is exhausted, rate-limited or failing,
// OmniRoute moves to the next. The ORDER is rank.mjs's: free, free-capped, `last` rows
// (Cloudflare), paid; inside a tier by the tool-task bench, then catalog order; models the
// ledger lists as dead are dropped (never emptying a class). An existing combo is updated in
// place and only when its members changed — never deleted, so the class never vanishes — and
// created only when missing. A connection harvest switched off for the day (neuron backstop)
// still counts as connected: the class keeps its member, the gateway skips it.
// Re-run after connecting a provider (Machine → Providers does) or re-ranking the catalog.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { api, catalog, connections, keychain } from "./omni.mjs";
import { orderMembers, readBench } from "./rank.mjs";

const BASE = process.env.OMNIROUTE_URL || "http://127.0.0.1:20128";
const ledger = () => {
  try {
    return JSON.parse(readFileSync(process.env.KUN_HARVEST_LEDGER || join(homedir(), ".claude", "state", "harvest.json"), "utf8"));
  } catch {
    return {};
  }
};

async function listedModels() {
  const key = keychain("OMNIROUTE_API_KEY");
  const r = await fetch(`${BASE}/v1/models`, { headers: { authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error(`/v1/models ${r.status}`);
  return new Set((await r.json()).data.map((m) => m.id));
}

// "<omniroute provider>/<model>" of every dead model in the ledger
export function deadSet(cat, led) {
  const dead = new Set();
  for (const row of led.providers || []) {
    const p = cat.providers.find((x) => x.id === row.id);
    if (p?.omniroute) for (const m of row.dead || []) dead.add(`${p.omniroute}/${m}`);
  }
  return dead;
}

// A pure plan: for each class, the members it should hold, given the connected providers.
export function plan(cat, connected, { bench = {}, dead = new Set(), now = Date.now() } = {}) {
  const out = {};
  for (const [name, spec] of Object.entries(cat.combos).filter(([n]) => !n.startsWith("$"))) {
    const rows = cat.providers.filter((p) => p.enabled && p.via === "omniroute" && p.omniroute && connected(p));
    out[name] = orderMembers(rows, spec, { bench, dead, now });
  }
  return out;
}

const memberIds = (c) => (c?.models || []).map((m) => (typeof m === "string" ? m : m.model || m.id)).filter(Boolean);

async function main() {
  const dry = process.argv.includes("--dry-run");
  const cat = catalog();
  const conns = (await connections()) || [];
  const listed = await listedModels();
  const led = ledger();
  const backstopped = (p) => !!(led.providers || []).find((r) => r.id === p.id)?.backstop;
  const connected = (p) => conns.some?.((c) => c.name === `kun-${p.id}` && ((c.isActive ?? c.active ?? true) || backstopped(p)));
  const existing = await api("GET", "/api/combos").catch(() => ({}));
  const have = existing?.combos || existing?.data || (Array.isArray(existing) ? existing : []);
  const wanted = plan(cat, connected, { bench: readBench(), dead: deadSet(cat, led) });
  const report = {};

  for (const [name, members] of Object.entries(wanted)) {
    for (const id of members) if (!listed.has(id)) console.error(`combos: ${id} is not in /v1/models — kept; OmniRoute skips it if it fails`);
    const old = have.find?.((c) => c.name === name);
    const changed = !old || JSON.stringify(memberIds(old)) !== JSON.stringify(members);
    report[name] = members;
    if (dry || !members.length || !changed) continue;
    if (old) await api("PUT", `/api/combos/${encodeURIComponent(old.id)}`, { models: members });
    else await api("POST", "/api/combos", { name, strategy: cat.combos[name].strategy || "priority", enabled: true, models: members, config: {} });
  }
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`combos: ${e.message || e}`);
    process.exit(1);
  });
}
