#!/usr/bin/env node
// replay.mjs — how good is the report classifier? Runs its prompt over past reports whose class a person decided
// (gold.json) and prints what would have been got wrong (databayt/kun#373).
//
//   node scripts/reports/replay.mjs [--prompt <file exporting reportRequest, checkReport>] [--limit n] [--jobs 3] [--out f.json]
//   node scripts/reports/replay.mjs --score f.json     score a saved run again, no calls
//
// The calls go through kun-claude.sh on the plan (haiku), never the paid front key, so this does not spend its daily cap.
// What matters, in order: a real report called spam (it could be rejected), then support and bug mixed up (it goes to the
// wrong desk), then the rest.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELP = new Set(["support", "question"]);

/** The desk a class goes to: support and question share one. */
export const route = (c) => (HELP.has(c) ? "support" : c);

/** gold.json -> Map(number -> accepted classes). */
export function goldOf(g) {
  const m = new Map();
  for (const [c, ns] of Object.entries(g.labels)) for (const n of ns) m.set(n, [c]);
  for (const [n, cs] of Object.entries(g.also ?? {})) m.set(Number(n), cs);
  return m;
}

/** The text the judge sends: the words, the page's path, the role (reports/parse.rs, model_text). */
export function modelText(body) {
  const [head, ...rest] = body.split(/^---\s*$/m);
  const tail = rest.join("\n");
  const url = tail.match(/\*\*Page\*\*:\s*`([^`]+)`/)?.[1];
  const role = tail.match(/\*\*Reporter\*\*:\s*(?:team · )?([A-Z_]+) \(id/)?.[1];
  let page = "";
  try { page = url ? new URL(url).pathname : ""; } catch { /* not a url */ }
  return [head.trim().slice(0, 1500), page && `\nPage: ${page}`, role && `Role: ${role}`].filter(Boolean).join("\n");
}

/** rows {n, want[], got, confidence} -> the numbers that decide the switches. `min` = the confidence a verdict needs. */
export function score(rows, min = { spam: 9, support: 7 }) {
  const done = rows.filter((r) => r.got);
  const real = (r) => !r.want.includes("spam");
  const right = (r) => r.want.map(route).includes(route(r.got));
  const toSupport = done.filter((r) => route(r.got) === "support" && r.confidence >= min.support);
  const bugs = done.filter((r) => r.want.includes("bug"));
  const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : null);
  return {
    answered: done.length,
    of: rows.length,
    right: pct(done.filter(right).length, done.length),
    realRejected: done.filter((r) => real(r) && r.got === "spam" && r.confidence >= min.spam).map((r) => r.n),
    realCalledSpam: done.filter((r) => real(r) && r.got === "spam").map((r) => r.n),
    spamCaught: pct(done.filter((r) => !real(r) && r.got === "spam" && r.confidence >= min.spam).length, done.filter((r) => !real(r)).length),
    supportRight: pct(toSupport.filter(right).length, toSupport.length),
    supportSent: toSupport.length,
    bugsFound: pct(bugs.filter((r) => r.got === "bug").length, bugs.length),
    wrong: done.filter((r) => !right(r)).map((r) => `#${r.n} ${r.want.join("/")} -> ${r.got} ${r.confidence}`),
  };
}

async function classify(mod, text) {
  const { messages, schema } = mod.reportRequest({ text });
  const system = `${messages[0].content}\n\nAnswer with one JSON object only, no code fence, that fits this schema: ${JSON.stringify(schema)}`;
  const { stdout } = await run(path.join(os.homedir(), ".claude/bin/kun-claude.sh"),
    ["-p", messages[1].content, "--model", "haiku", "--system-prompt", system, "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--max-turns", "1"],
    { env: { ...process.env, KUN_JOB: "reports:replay" }, cwd: os.tmpdir(), timeout: 120_000, maxBuffer: 1 << 22 });
  const json = stdout.slice(stdout.indexOf("{"), stdout.lastIndexOf("}") + 1);
  const r = mod.checkReport(JSON.parse(json));
  if (!r.ok) throw new Error(`bad answer: ${r.error}`);
  return r.report;
}

async function main(argv) {
  const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
  const saved = opt("--score");
  if (saved) return console.log(JSON.stringify(score(JSON.parse(fs.readFileSync(saved, "utf8"))), null, 2));

  const mod = await import(pathToFileURL(path.resolve(opt("--prompt", path.join(HERE, "../../.claude/scripts/lib/local.mjs")))));
  const gold = JSON.parse(fs.readFileSync(path.join(HERE, "gold.json"), "utf8"));
  const want = goldOf(gold);
  const { stdout } = await run("gh", ["issue", "list", "--repo", gold.repo, "--label", "report", "--state", "all", "--limit", "500", "--json", "number,body"], { maxBuffer: 1 << 26 });
  const todo = JSON.parse(stdout).filter((i) => want.has(i.number)).slice(0, Number(opt("--limit", 1000)));
  const rows = [];
  const queue = [...todo];
  const worker = async () => {
    for (let i; (i = queue.shift()); ) {
      const row = { n: i.number, want: want.get(i.number) };
      try { const a = await classify(mod, modelText(i.body)); row.got = a.class; row.confidence = a.confidence; } catch (e) { row.error = String(e.message).split("\n")[0].slice(0, 200); }
      rows.push(row);
    }
  };
  await Promise.all(Array.from({ length: Number(opt("--jobs", 3)) }, worker));
  rows.sort((a, b) => a.n - b.n);
  const out = opt("--out");
  if (out) fs.writeFileSync(out, JSON.stringify(rows, null, 1));
  const missing = [...want.keys()].filter((n) => !todo.some((i) => i.number === n));
  console.log(JSON.stringify({ ...score(rows), errors: rows.filter((r) => r.error).length, firstError: rows.find((r) => r.error)?.error, missing }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
