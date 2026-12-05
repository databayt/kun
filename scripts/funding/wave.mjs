#!/usr/bin/env node
// Funding wave — ten programs at a time, one human yes (kun#280). The school wave's twin: hogwarts scripts/funnel/next-wave.ts.
//
//   pnpm funding:wave --propose [--print]     pick 10 (ELIGIBLE then TO_REVIEW, deadline soonest, rung ascending, Databayt/Hogwarts before Founder)
//                                             → jobs/funding/waves/fN.proposal.json (program ids + variant per type + body hashes; approved: null)
//   pnpm funding:wave --approve fN --by <login>   record the yes; refuses when an opener's text changed since the proposal
//   pnpm funding:wave --score [fN]            per-wave counts from the live statuses → fN.score.json
//   pnpm funding:wave --rehash                rewrite bodyHash in jobs/funding/templates.json after editing a body
//
// Programs come from Twenty (Databayt workspace) through scripts/lib/twenty-rest.mjs; the key is the Keychain's, never printed.
// The Machine reads the newest proposal through scripts/machine/sales-sync.mjs → /api/machine/sales/funding.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { approveProposal, brokenHashes, buildProposal, pickWave, scoreWave, sha256, staleVariants } from "./lib.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const DIR = process.env.FUNDING_HOME || join(ROOT, "jobs/funding");
const WAVES = join(DIR, "waves");
const TEMPLATES = join(DIR, "templates.json");
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n) => {
  const i = argv.indexOf(`--${n}`);
  const v = i >= 0 ? argv[i + 1] : undefined;
  return v && !v.startsWith("--") ? v : "";
};
const validWave = (s) => /^f\d{1,4}$/.test(s);
const fail = (m) => {
  console.error(`funding:wave: ${m}`);
  process.exit(1);
};

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const loadTemplates = () => (existsSync(TEMPLATES) ? readJson(TEMPLATES) : fail(`no ${TEMPLATES}`));
const proposalPath = (w) => join(WAVES, `${w}.proposal.json`);
const loadProposal = (w) => (existsSync(proposalPath(w)) ? readJson(proposalPath(w)) : null);
const waveIds = () => (existsSync(WAVES) ? readdirSync(WAVES).map((f) => /^(f\d+)\.proposal\.json$/.exec(f)?.[1]).filter(Boolean) : []);
const save = (p, v) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`);
};

async function livePrograms() {
  const { twentyGet, twentyKey, recordRows } = await import("../lib/twenty-rest.mjs");
  const key = twentyKey("databayt");
  if (!key) fail("no Databayt Twenty key (Keychain databayt-twenty/databayt)");
  const rows = [];
  let cursor = "";
  for (let i = 0; i < 10; i++) {
    const r = await twentyGet(`/rest/fundingPrograms?limit=200&depth=0${cursor ? `&starting_after=${encodeURIComponent(cursor)}` : ""}`, key);
    if (!r.ok) fail(`Twenty answered ${r.status}`);
    rows.push(...recordRows(r.body, "fundingPrograms"));
    if (!r.body?.pageInfo?.hasNextPage) break;
    cursor = r.body.pageInfo.endCursor;
  }
  return rows;
}

async function propose() {
  const { variants } = loadTemplates();
  const bad = brokenHashes(variants);
  if (bad.length) fail(`bodyHash is stale for ${bad.join(", ")} — run --rehash`);
  const taken = new Set(waveIds().flatMap((w) => loadProposal(w).rows.map((r) => r.programId)));
  const n = Math.max(0, ...waveIds().map((w) => Number(w.slice(1)))) + 1;
  const picks = pickWave(await livePrograms(), { taken });
  if (!picks.length) fail("no candidate programs left");
  const p = buildProposal(`f${n}`, picks, variants);
  if (flag("print")) return console.log(JSON.stringify(p, null, 2));
  save(proposalPath(p.wave), p);
  console.log(`proposal ${p.wave}: ${p.size} programs, variants ${p.variants.map((v) => `${v.id} ${v.bodyHash.slice(0, 8)}`).join(", ")}\n→ ${proposalPath(p.wave)}\nApprove: pnpm funding:wave --approve ${p.wave} --by <login>`);
}

function approve() {
  const wave = opt("approve");
  const by = opt("by");
  if (!validWave(wave) || !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(by)) fail("usage: --approve <fN> --by <login>");
  const p = loadProposal(wave);
  if (!p) fail(`no proposal for ${wave} — run --propose first`);
  const stale = staleVariants(p, loadTemplates().variants);
  if (stale.length) fail(`proposal ${wave} is stale: ${stale.join(", ")} changed since it was drawn — run --propose again`);
  save(proposalPath(wave), approveProposal(p, by));
  console.log(`${wave} approved by ${by}: ${p.size} programs → ${proposalPath(wave)}`);
}

async function score() {
  const only = opt("score");
  const waves = only ? [only] : waveIds();
  if (!waves.length) fail("no waves yet");
  const live = new Map((await livePrograms()).map((r) => [r.id, r]));
  for (const w of waves) {
    const p = loadProposal(w);
    if (!p) fail(`no proposal for ${w}`);
    const s = scoreWave(p, live);
    save(join(WAVES, `${w}.score.json`), s);
    console.log(`${w}: submitted ${s.submitted} · interview ${s.interview} · accepted ${s.accepted} · rejected ${s.rejected} · claimed ${s.claimed} (of ${s.size}${s.missing ? `, ${s.missing} gone` : ""})`);
  }
}

function rehash() {
  const t = loadTemplates();
  for (const v of t.variants) v.bodyHash = sha256(v.body);
  save(TEMPLATES, t);
  console.log(`rehashed ${t.variants.length} variants`);
}

if (flag("rehash")) rehash();
else if (flag("approve")) approve();
else if (flag("score")) await score();
else if (flag("propose")) await propose();
else fail("usage: --propose | --approve <fN> --by <login> | --score [fN] | --rehash");
