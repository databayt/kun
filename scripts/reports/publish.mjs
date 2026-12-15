#!/usr/bin/env node
// publish.mjs — sends .claude/reports.json to the report service, where every registered machine reads it each minute.
//
//   node scripts/reports/publish.mjs            show what changes, and send it
//   node scripts/reports/publish.mjs --show     what the machines read now; sends nothing
import * as lib from "./lib.mjs";

const { $comment, ...next } = lib.fileConfig();
const now = (await lib.refresh()).config ?? {};
if (process.argv.includes("--show")) console.log(JSON.stringify(now, null, 1));
else {
  if (!Number.isFinite(Date.parse(next.since ?? ""))) throw new Error("since is not a date: every machine would stop");
  if (next.repos?.length) throw new Error("repos must stay empty: old apps would judge by the old rules");
  const changed = Object.keys({ ...now, ...next }).filter((k) => JSON.stringify(now[k]) !== JSON.stringify(next[k]));
  for (const k of changed) console.log(`${k}: ${JSON.stringify(now[k])} -> ${JSON.stringify(next[k])}`);
  if (changed.length) await lib.service("/v1/loop/config", next);
  console.log(changed.length ? "published" : "nothing changed");
}
