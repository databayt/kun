// front-bench.mts — Jibril on Haiku 5.5: the production runFront path on a labelled set (kun#351).
//   FRONT_ANTHROPIC_API_KEY=$(security find-generic-password -s databayt -a FRONT_ANTHROPIC_API_KEY -w) \
//     pnpm exec tsx .claude/scripts/front-bench.mts [--set holdout|fresh] [--effort low|medium] [--thinking off] [--json out.json]
// Spends from the front lane's own capped key only (never ANTHROPIC_API_KEY); an in-memory store stands in for the database.
// Request settings are varied here by rewriting the params; prompt changes are tested by changing local.mjs, never here.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  realCreate,
  runFront,
  type Create,
  type FrontStore,
} from "../../src/lib/machine/front.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const a = process.argv.slice(2);
const val = (k: string, d?: string) => {
  const i = a.indexOf("--" + k);
  return i >= 0 ? a[i + 1] : d;
};
const set = val("set", "holdout")!;
const effort = val("effort");
const thinkingOff = val("thinking") === "off";
const file =
  set === "fresh" ? "local-bench.fresh.json" : "front-bench.holdout.json";
const raw = JSON.parse(fs.readFileSync(path.join(HERE, file), "utf8"));
const cases: [string, string][] =
  set === "fresh"
    ? raw.routing.filter((c: [string, string | null]) => c[1])
    : raw.cases;

const env = { ...process.env, FRONT_HAIKU_ENABLED: "1" };
const base = realCreate(env);
if (!base) {
  console.error("no FRONT_ANTHROPIC_API_KEY");
  process.exit(1);
}
const stops: Record<string, number> = {};
const create: Create = async (params, opts) => {
  const p = {
    ...params,
    output_config: {
      ...(params.output_config as object),
      ...(effort ? { effort } : {}),
    },
  } as Record<string, unknown>;
  if (thinkingOff) p.thinking = { type: "disabled" };
  const r = await base(p, opts);
  const cat = (r as { stop_details?: { category?: string } }).stop_details
    ?.category;
  if (r.stop_reason !== "end_turn")
    stops[`${r.stop_reason}${cat ? ":" + cat : ""}`] =
      (stops[`${r.stop_reason}${cat ? ":" + cat : ""}`] ?? 0) + 1;
  return r;
};
const store: FrontStore = {
  reserveDay: async () => true,
  releaseDay: async () => {},
  reserveMonth: async () => true,
  adjustMonth: async () => {},
  closeMonth: async () => {},
};
let cost = 0;
const log = (l: Record<string, unknown>) => {
  if (typeof l.cost === "number") cost += l.cost;
};
const deps = { env, create: () => create, store, now: () => new Date(), log };

const isAr = (t: string) => /[؀-ۿ]/.test(t);
const score = {
  en: { n: 0, right: 0, wrong: 0, quiet: 0 },
  ar: { n: 0, right: 0, wrong: 0, quiet: 0 },
};
const rows: Record<string, unknown>[] = [],
  ms: number[] = [];
const pool = 4;
let next = 0;
async function worker() {
  for (;;) {
    const i = next++;
    if (i >= cases.length) return;
    const [text, want] = cases[i];
    const t0 = Date.now();
    const r = (await runFront(deps, "bench", {
      op: "decide",
      text,
    } as never)) as {
      ok: boolean;
      reason?: string;
      decision?: { kind: string; dept?: string | null };
    };
    ms.push(Date.now() - t0);
    const d = r.ok ? r.decision! : { kind: "error:" + r.reason, dept: null };
    const s = score[isAr(text) ? "ar" : "en"];
    s.n++;
    let verdict: string;
    if (want === "talk")
      verdict =
        d.kind === "answer" || d.kind === "unsure"
          ? "right"
          : d.kind.startsWith("error")
            ? "quiet"
            : "wrong";
    else if (want === "split")
      verdict =
        d.kind === "split"
          ? "right"
          : d.kind === "unsure" || d.kind.startsWith("error")
            ? "quiet"
            : "wrong";
    else
      verdict =
        d.kind === "delegate"
          ? d.dept === want
            ? "right"
            : "wrong"
          : d.kind === "unsure" || d.kind.startsWith("error")
            ? "quiet"
            : "wrong";
    (s as Record<string, number>)[verdict]++;
    rows.push({ text, want, kind: d.kind, dept: d.dept ?? null, verdict });
  }
}
await Promise.all(Array.from({ length: pool }, worker));
const med = [...ms].sort((x, y) => x - y)[Math.floor(ms.length / 2)];
const p90 = [...ms].sort((x, y) => x - y)[Math.floor(ms.length * 0.9)];
const fmt = (s: typeof score.en) =>
  `${s.right}/${s.n} right, ${s.wrong} wrong, ${s.quiet} quiet`;
console.log(
  `set=${set} effort=${effort ?? "default(low)"} thinking=${thinkingOff ? "off" : "unset"}`,
);
console.log(
  `EN ${fmt(score.en)} | AR ${fmt(score.ar)} | median ${med} ms, p90 ${p90} ms | $${(cost / 1e6).toFixed(4)} | stops ${JSON.stringify(stops)}`,
);
for (const r of rows)
  if (r.verdict !== "right")
    console.log(
      `  ${r.verdict}: ${r.text} -> ${r.kind}${r.dept ? ":" + r.dept : ""} (want ${r.want})`,
    );
const out = val("json");
if (out)
  fs.writeFileSync(
    out,
    JSON.stringify(
      { set, effort, thinkingOff, score, med, p90, cost, stops, rows },
      null,
      2,
    ),
  );
