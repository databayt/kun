#!/usr/bin/env node
// pool-probe.mjs — the token pool's two readiness probes, in Node so they run on macOS, Linux and
// Windows (the python3 originals do not: python3 is absent or a Store alias on a Windows laptop).
//
//   node pool-probe.mjs ready     the ledger is fresh and the free `code` combo has members
//   node pool-probe.mjs keys      at least 3 free providers have a connected key
//
// Reads ~/.claude/state/harvest.json (written by harvest.mjs; schema in its header). One line on
// stdout, never a secret. Exit 0 pass · 1 fail · 2 not applicable (no ledger yet, for `keys`).
// The kun-ready probes p_pool_ready / p_pool_keys call this. Env KUN_HARVEST_LEDGER overrides the path (tests).
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const MAX_AGE_S = 7200;
const MIN_CONNECTED = 3;
const FREE_TIERS = ["keyless", "free", "free-capped"];

export function ready(d, nowMs = Date.now()) {
  const ageS = (nowMs - new Date(d.updated).getTime()) / 1000;
  const code = d.combos?.code;
  if (!(d.pool_ready && code?.ready)) return { ok: false, msg: "pool not ready (no connected free provider or empty code)" };
  if (!(ageS <= MAX_AGE_S)) return { ok: false, msg: `ledger is ${Math.floor(ageS / 3600)}h old` };
  return { ok: true, msg: `pool ready · code ${code.members.length} models` };
}

export function keys(d) {
  const free = (d.providers || []).filter((p) => p.enabled && p.via === "omniroute" && FREE_TIERS.includes(p.tier));
  const on = free.filter((p) => p.status === "connected");
  const miss = free.filter((p) => p.status === "needs-key").map((p) => p.id);
  const msg = `${on.length} of ${free.length} free providers connected` + (miss.length ? ` — add keys: ${miss.join(", ")}` : "");
  return { ok: on.length >= MIN_CONNECTED, msg };
}

function main() {
  const mode = process.argv[2];
  const file = process.env.KUN_HARVEST_LEDGER || join(homedir(), ".claude", "state", "harvest.json");
  if (mode !== "ready" && mode !== "keys") {
    console.log("usage: pool-probe.mjs ready|keys");
    process.exit(64);
  }
  if (!existsSync(file)) {
    console.log("no harvest ledger yet");
    process.exit(mode === "keys" ? 2 : 1);
  }
  let d;
  try {
    d = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    console.log("harvest ledger is unreadable");
    process.exit(1);
  }
  const r = mode === "ready" ? ready(d) : keys(d);
  console.log(r.msg);
  process.exit(r.ok ? 0 : 1);
}

import { fileURLToPath } from "node:url";
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
