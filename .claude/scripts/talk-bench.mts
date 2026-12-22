// talk-bench.mts — the chat door's talk operation (kun#570) on labelled openings, through the production runFront path.
//   FRONT_ANTHROPIC_API_KEY=$(security find-generic-password -s databayt -a FRONT_ANTHROPIC_API_KEY -w) \
//     pnpm exec tsx .claude/scripts/talk-bench.mts [--set dev|holdout] [--show]
// Spends from the front lane's own capped key only; an in-memory store stands in for the database.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  realCreate,
  runFront,
  type FrontStore,
} from "../../src/lib/machine/front.ts";
import type { FrontRequest } from "../../src/lib/machine/contract.ts";

type Case = {
  text: string;
  next: string[];
  dept: string | null;
  turns?: FrontRequest["turns"];
  asked?: number;
};
const a = process.argv.slice(2);
const set = a.includes("--set") ? a[a.indexOf("--set") + 1] : "dev";
const here = path.dirname(fileURLToPath(import.meta.url));
const cases: Case[] = JSON.parse(
  fs.readFileSync(path.join(here, "talk-bench.cases.json"), "utf8"),
)[set];
const env = { ...process.env, FRONT_HAIKU_ENABLED: "1" };
const create = realCreate(env);
if (!create) throw new Error("no FRONT_ANTHROPIC_API_KEY");
const yes = async () => true;
const none = async () => {};
const store: FrontStore = {
  reserveDay: yes,
  releaseDay: none,
  reserveMonth: yes,
  adjustMonth: none,
  closeMonth: none,
};
let cost = 0;
const log = (l: Record<string, unknown>) => {
  if (typeof l.cost === "number") cost += l.cost;
};

type Row = { c: Case; out: Awaited<ReturnType<typeof runFront>>; ms: number };
const rows: Row[] = [];
const todo = [...cases];
// Four at a time: quick, and each wait stays close to what one person sees.
const worker = async () => {
  for (let c = todo.shift(); c; c = todo.shift()) {
    const t0 = Date.now();
    const out = await runFront(
      { env, create: () => create, store, now: () => new Date(), log },
      "bench",
      { op: "talk", text: c.text, turns: c.turns, asked: c.asked },
    );
    rows.push({ c, out, ms: Date.now() - t0 });
  }
};
await Promise.all([worker(), worker(), worker(), worker()]);

let next = 0;
let dept = 0;
let refused = 0;
for (const { c, out, ms } of rows) {
  const t = out.ok && out.op === "talk" ? out.talk : null;
  if (!t) refused++;
  const okNext = !!t && c.next.includes(t.next);
  const okDept = !c.dept || t?.dept === c.dept;
  if (okNext) next++;
  if (c.dept && okDept) dept++;
  if (!okNext || !okDept || a.includes("--show"))
    console.log(
      okNext && okDept ? "ok" : "x ",
      `${ms}ms`,
      c.text,
      "| want",
      c.next.join("/"),
      c.dept ?? "any",
      "| got",
      JSON.stringify(t ?? out),
    );
}
const ms = rows.map((r) => r.ms).sort((x, y) => x - y);
const named = cases.filter((c) => c.dept).length;
console.log(
  `${set}: next ${next}/${rows.length}, dept ${dept}/${named}, refused ${refused}, median ${ms[Math.floor(ms.length / 2)]} ms, p90 ${ms[Math.floor(ms.length * 0.9)]} ms, $${(cost / 1e6).toFixed(4)}`,
);
