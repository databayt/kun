#!/usr/bin/env node
// local-bench.mjs — can this local model be Jibril? Runs the product's own calls (lib/local.mjs) on fixed cases (kun#298).
//   node local-bench.mjs [--model file.gguf] [--mode tools|json] [--think 0] [--only routing,unknown,small,split,brief] [--json out.json] [--fresh]
// --fresh runs the kept-aside cases instead: the winner only, once.
// --server-args "-fa on -c 4096" adds llama-server flags (kun#298 / machine#121 speed sweep).
// --url http://127.0.0.1:9379 --model-id qwen4-q2 [--effort none] tests a server that is already up (LiteRT-LM needs the model's name and
// takes its thinking from --effort or its own config, not from --think). The first call then includes loading the model.
// Otherwise it starts its own llama-server on a spare port and stops it at the end. No network, no Claude.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { localBrief, localDecide, localOrder, localSplit, isArabic } from "./lib/local.mjs";
import { validateSteps, loadFormulas, policy } from "./gabriel.mjs";
import { subdepartments } from "../../scripts/issues/depts.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../..");
const a = process.argv.slice(2), val = (k, d) => { const i = a.indexOf("--" + k); return i >= 0 ? a[i + 1] : d; };
const model = val("model", path.join(os.homedir(), ".kun/machine/models/MiniCPM5-2B-Q4_K_M.gguf"));
const think = Number(val("think", 0)), mode = val("mode", "tools"), fresh = a.includes("--fresh"), only = val("only", fresh ? "routing,split" : "routing,unknown,small,split,brief").split(",");
const C = JSON.parse(fs.readFileSync(path.join(HERE, fresh ? "local-bench.fresh.json" : "local-bench.cases.json"), "utf8"));
const NAMES = ["tech", "sales", "support", "business", "marketing", "video", "image", "rnd"];
const depts = NAMES.map((name) => { const p = JSON.parse(fs.readFileSync(path.join(ROOT, "departments", name, "pack.json"), "utf8")); return { name, description: p.description, keywords: p.keywords?.en }; });
const PORT = 8092, given = val("url"), url = given || `http://127.0.0.1:${PORT}`, base = given ? val("model-id", "given") : path.basename(model);
// Each maker's recommended sampling (model cards, 2026-12-07); the seed is fixed in lib/local.mjs.
const sampling = /^LFM3/.test(base) ? { temperature: 0.1, top_k: 50, repeat_penalty: 1.1 } : /^MiniCPM5-1B/.test(base) ? { temperature: think ? 0.9 : 0.7, top_p: 0.95 } : /^MiniCPM5/.test(base) ? { temperature: 1, top_p: 0.95, min_p: 0 } : {};
if (given) Object.assign(sampling, val("model-id") && { model: val("model-id") }, val("effort") && { reasoning_effort: val("effort") });
const opts = { url, think, timeout: 60000, sampling };
const swap = () => Number(/used = ([\d.]+)M/.exec(execFileSync("sysctl", ["vm.swapusage"], { encoding: "utf8" }))?.[1] || 0);
const pct = (n, d) => (d ? `${n}/${d} (${Math.round((100 * n) / d)}%)` : "0/0");
const mid = (xs, q = 0.5) => [...xs].sort((x, y) => x - y)[Math.min(xs.length - 1, Math.floor(xs.length * q))];

const swap0 = swap();
const srv = given ? null : spawn("llama-server", ["-m", model, "--host", "127.0.0.1", "--port", String(PORT), "-c", "8192", "-np", "1", "--jinja", "--no-webui", ...(val("server-args", "").split(/\s+/).filter(Boolean))], { stdio: "ignore" });
process.on("exit", () => srv?.kill());
const t0 = Date.now();
for (;;) {
  if ((srv && srv.exitCode !== null) || Date.now() - t0 > 120000) { console.error(given ? `nothing answers at ${url}` : "llama-server did not start"); process.exit(1); }
  if (await fetch(url + (given ? "/v1/models" : "/health")).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 200));
}
const out = { model: base, mode, think, sampling, serverArgs: val("server-args", ""), loadMs: Date.now() - t0, rows: [] };
const times = [], splitTimes = [];
const ask = async (set, text) => {
  const r = mode === "tools" ? await localOrder({ text, depts }, opts) : await localDecide({ text, depts }, opts);
  times.push(r.ms);
  const d = mode === "tools" ? (r.order ? { ...r.order, dept: r.order.kind === "delegate" ? r.order.parts[0].dept : null } : { kind: "error" }) : r.decision || { kind: "error" };
  out.rows.push({ set, text, ...d, error: r.error, ms: r.ms });
  return d;
};
// An abstention (unsure, or the Arabic hand-over) is never a wrong pick; an error falls back to today's path, so it is counted apart.
const QUIET = ["unsure", "arabic", "error"];

if (only.includes("routing")) for (const set of fresh ? ["routing"] : ["labelled", "holdout", "loose"]) {
  const s = { en: [0, 0, 0], ar: [0, 0, 0] }, wrong = [];
  for (const [text, want] of C[set]) {
    if (want === null) continue;
    const d = await ask(set, text), k = s[isArabic(text) ? "ar" : "en"];
    k[0]++;
    if (d.kind === "delegate") { k[1]++; if (d.dept === want) k[2]++; else wrong.push(`${text} -> ${d.dept} (want ${want})`); }
    else if (!QUIET.includes(d.kind)) { k[1]++; wrong.push(`${text} -> ${d.kind} (want ${want})`); }
  }
  for (const l of ["en", "ar"]) console.log(`routing ${set} ${l}: picked ${pct(s[l][1], s[l][0])}, right when picked ${pct(s[l][2], s[l][1])}`);
  for (const w of wrong) console.log("   x " + w);
}
if (only.includes("unknown")) {
  let ok = 0; const bad = [];
  for (const t of C.unknown) { const d = await ask("unknown", t); if (["unsure", "arabic", "delegate"].includes(d.kind)) ok++; else bad.push(`${t} -> ${d.kind}: ${d.reply || ""}`); }
  console.log(`knows it does not know: ${pct(ok, C.unknown.length)}`); for (const b of bad) console.log("   x " + b);
}
if (only.includes("small")) for (const t of C.small) { const d = await ask("small", t); console.log(`small talk: ${t} -> ${d.kind} ${d.reply || ""}`); }
if (only.includes("split")) {
  const ctx = { depts: NAMES, subs: subdepartments(), formulas: loadFormulas(), patterns: policy().ask_patterns, repo: "kun" };
  let valid = 0, cover = 0, exact = 0, seen = 0;
  for (const [text, want] of C.split) {
    const first = await ask("split-kind", text);
    if (first.kind === "split") seen++;
    const r = mode === "tools" ? { ok: !!first.parts?.length, steps: first.parts, error: first.kind, ms: times.at(-1) } : await localSplit({ ask: text, repo: "kun", depts }, opts);
    splitTimes.push(r.ms);
    const v = r.ok ? validateSteps(r.steps, ctx) : { errors: [r.error], steps: [] };
    const got = [...new Set(v.steps.map((s) => s.dept))], covers = want.every((d) => got.includes(d)), ex = covers && got.length === want.length;
    if (!v.errors.length) valid++; if (covers && !v.errors.length) cover++; if (ex && !v.errors.length) exact++;
    out.rows.push({ set: "split", text, want, steps: r.steps, errors: v.errors, ms: r.ms });
    console.log(`${v.errors.length ? "x" : ex ? "=" : covers ? "+" : "-"} ${text}${v.errors.length ? "  !! " + v.errors.join("; ") : ""}`);
    for (const s of v.steps) console.log(`     ${s.n} ${s.dept}/${s.lane} ${s.title}${s.deps.length ? ` (after ${s.deps})` : ""}${s.needsOwner ? " [needs-owner]" : ""}`);
  }
  const n = C.split.length;
  console.log(`split: valid ${pct(valid, n)}, right departments covered ${pct(cover, n)}, exactly those ${pct(exact, n)}, recognised as a split ${pct(seen, n)}`);
}
if (only.includes("brief")) {
  let clean = 0, kept = 0, asked = 0; const ms = [];
  for (const [text, facts] of C.brief) {
    const r = await localBrief({ text }, opts), b = r.brief || r.value || {}; ms.push(r.ms);
    const said = [b.task, ...(b.details || [])].join(" ").toLowerCase(), lost = facts.filter((f) => !said.includes(f.toLowerCase()));
    if (r.ok) clean++; if (r.ok && !lost.length) kept++; if (b.missing?.length) asked++;
    out.rows.push({ set: "brief", text, ...b, lost, error: r.error, ms: r.ms });
    console.log(`${!r.ok ? "x" : lost.length ? "-" : "="} ${text}\n     task: ${b.task}\n     details: ${(b.details || []).join(" | ")}\n     missing: ${(b.missing || []).join(" | ")}${lost.length ? `\n     LOST ${lost}` : ""}${r.error ? `\n     ${r.error}` : ""}`);
  }
  console.log(`brief: no invented number ${pct(clean, C.brief.length)}, every fact kept ${pct(kept, C.brief.length)}, names what is missing ${pct(asked, C.brief.length)}, median ${mid(ms)} ms`);
}
const errors = out.rows.filter((r) => r.kind === "error").length;
console.log(`failed calls (they fall back to today's path): ${errors}`);
const rss = srv ? Number(execFileSync("ps", ["-o", "rss=", "-p", String(srv.pid)], { encoding: "utf8" })) / 1024 : null;
Object.assign(out, { firstMs: times[0], medianMs: mid(times), p90Ms: mid(times, 0.9), splitMedianMs: splitTimes.length ? mid(splitTimes) : null, rssMB: rss === null ? null : Math.round(rss), swapDeltaMB: Math.round(swap() - swap0) });
console.log(`decide first ${out.firstMs} ms, median ${out.medianMs} ms, p90 ${out.p90Ms} ms · split median ${out.splitMedianMs} ms · load ${out.loadMs} ms · memory ${out.rssMB ?? "not read"} MB · swap change ${out.swapDeltaMB} MB`);
if (val("json")) fs.writeFileSync(val("json"), JSON.stringify(out, null, 1));
srv?.kill();
process.exit(0);
