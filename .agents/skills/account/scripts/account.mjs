#!/usr/bin/env node
// account.mjs — the account lifecycle: plan a signup, record it, verify it, keep it healthy. Zero deps.
//
//   node account.mjs list [--category c] | plan <id> [--for person|org|brand:<id>] [--json]
//   node account.mjs status [--json] [--no-probe] | doctor [--json] | verify <id> [--for brand:<id>]
//   node account.mjs record <id> --owner x --keychain a,b --used-by x,y --notes ".." [--renew-at YYYY-MM-DD]
//   node account.mjs email plan [--members a,b] [--departments x,y] [--json]   (no network)
//   node account.mjs init [--from-json path]
// Env: KUN_ACCOUNTS_DIR (recipes), KUN_ENTITY (entity.json), KUN_LEDGER (ledger). Never prints a secret.

import { spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { hasSecret } from "../../../scripts/keychain.mjs";
import * as L from "./account-lib.mjs";

export * from "./account-lib.mjs";

const BOOL = new Set(["json", "no-probe"]);
export function parseArgs(argv) {
  const a = { cmd: null, id: null, flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t.startsWith("--")) {
      const [k, ...v] = t.slice(2).split("=");
      a.flags[k] = BOOL.has(k) ? true : v.length ? v.join("=") : argv[++i];
    } else if (!a.cmd) a.cmd = t;
    else if (!a.id) a.id = t;
  }
  return a;
}

const list = (s) => (s ? String(s).split(",").map((x) => x.trim()).filter(Boolean) : []);
const out = (o, json, text) => console.log(json ? JSON.stringify(o, null, 2) : text);
const die = (msg, code = 1) => { console.error(`account: ${msg}`); process.exit(code); };
// Presence only (never -w). "svc/acct" -> exact item; "svc" -> any account under that service.
export function hasPointer(p) {
  const q = L.parsePointer(p);
  if (!q) return false;
  if (process.platform === "darwin") {
    const args = ["find-generic-password", "-s", q.service, ...(q.account ? ["-a", q.account] : [])];
    return spawnSync("/usr/bin/security", args, { stdio: "ignore" }).status === 0;
  }
  return hasSecret(q.service, q.account || q.service);
}
const probe = (cmd) => spawnSync("sh", ["-c", cmd], { stdio: "ignore", timeout: 10000 }).status === 0;
const table = (rows) => rows.map((r) => r.map((c) => String(c ?? "")).join("  ")).join("\n");

function cmdList(a) {
  const rs = L.loadRecipes().filter((r) => !a.flags.category || r.category === a.flags.category);
  out(rs.map(({ id, category, cost, title }) => ({ id, category, cost, title })), a.flags.json,
    table(rs.map((r) => [r.id.padEnd(18), String(r.category).padEnd(9), String(r.cost).padEnd(9), r.title])) || "no recipes");
  return 0;
}

function cmdPlan(a) {
  if (!a.id) die("usage: plan <id>", 2);
  const recipe = L.loadRecipe(a.id);
  if (!recipe) die(`no recipe "${a.id}" in ${L.paths().recipes}`);
  const ids = L.loadRecipes().map((r) => r.id);
  const plan = L.buildPlan(recipe, L.loadEntity(), { forTarget: a.flags.for, ledger: L.loadLedger(), ids });
  out(plan, a.flags.json, L.renderPlan(plan));
  return 0;
}

function cmdStatus(a) {
  const recipes = L.loadRecipes(); const ids = recipes.map((r) => r.id); const ledger = L.loadLedger();
  const rows = ledger.map((r) => {
    const pointers = Object.fromEntries((r.keychain || []).map((p) => [p, hasPointer(p)]));
    const expiring = r.renewAt && L.daysUntil(r.renewAt) <= 30;
    const missing = Object.values(pointers).includes(false);
    return { service: r.service, recipe: L.matchRecipe(r, ids), pointers, state: expiring ? "expiring" : missing ? "keys-missing" : "ok", renewAt: r.renewAt || null };
  });
  const recorded = new Set(rows.map((r) => r.recipe).filter(Boolean));
  const unrecorded = a.flags["no-probe"] ? [] : recipes.filter((r) => r.cli?.probe && !recorded.has(r.id) && probe(r.cli.probe)).map((r) => r.id);
  const text = [table(rows.map((r) => [r.service.padEnd(24), String(r.recipe || "-").padEnd(16), r.state.padEnd(12), `${Object.values(r.pointers).filter(Boolean).length}/${Object.keys(r.pointers).length} keys`])),
    ...unrecorded.map((id) => `${id.padEnd(24)} unrecorded (cli works, no ledger row)`)].join("\n");
  out({ rows, unrecorded }, a.flags.json, text);
  return 0;
}

function cmdDoctor(a) {
  const f = L.doctorFindings(L.loadLedger(), L.loadRecipes(), { hasPointer });
  out(f, a.flags.json, f.length ? f.map((x) => `${x.level.toUpperCase().padEnd(5)} ${x.code.padEnd(10)} ${x.msg}`).join("\n") : "ok — no findings");
  return f.some((x) => x.level === "error") ? 1 : 0;
}

export function recordRow(ledger, id, flags, recipe, now = new Date()) {
  const vals = [id, flags.owner, flags.keychain, flags["used-by"], flags.notes, flags["renew-at"]];
  if (vals.some((v) => v != null && L.looksSecret(v))) return { refused: true };
  const i = ledger.findIndex((r) => r.service === id);
  const row = i >= 0 ? { ...ledger[i] } : { service: id, url: recipe?.url, identity: recipe?.identity, createdAt: now.toISOString().slice(0, 10), keychain: [], usedBy: [], notes: "" };
  if (recipe) row.recipe = recipe.id;
  if (flags.owner) row.owner = flags.owner;
  if (flags.keychain != null) row.keychain = list(flags.keychain);
  if (flags["used-by"] != null) row.usedBy = list(flags["used-by"]);
  if (flags.notes != null) row.notes = flags.notes;
  if (flags["renew-at"]) row.renewAt = flags["renew-at"];
  const next = [...ledger]; if (i >= 0) next[i] = row; else next.push(row);
  return { refused: false, row, ledger: next, created: i < 0 };
}

function cmdRecord(a) {
  if (!a.id) die("usage: record <id> --owner .. --keychain a,b --used-by x --notes ..", 2);
  const r = recordRow(L.loadLedger(), a.id, a.flags, L.loadRecipe(a.id));
  if (r.refused) die("refused: a value looks like a secret — record pointers (svc/NAME), never values", 2);
  const p = L.paths().ledger; mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(r.ledger, null, 2) + "\n");
  console.log(`${r.created ? "added" : "updated"} ${a.id} in ${p}`);
  return 0;
}

const machinesDir = () => process.env.KUN_MACHINES_DIR || join(L.KUN, "machines");
function loadMachines() {
  try { return readdirSync(machinesDir()).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(machinesDir(), f), "utf8"))); } catch { return []; }
}

function cmdEmail(a) {
  if (a.id !== "plan") die("usage: email plan [--members a,b] [--departments x,y] [--json]", 2);
  const plan = L.emailPlan(L.loadEntity(), loadMachines(), L.loadLedger(), { members: a.flags.members ? list(a.flags.members) : null, departments: a.flags.departments ? list(a.flags.departments) : null });
  out(plan, a.flags.json, L.renderEmailPlan(plan));
  return plan.usage.some((u) => u.over) ? 1 : 0;
}

function cmdVerify(a) {
  let recipe = a.id && L.loadRecipe(a.id);
  if (!recipe) die(`no recipe "${a.id}"`);
  if (a.flags.for?.startsWith("brand:")) recipe = L.fillPlaceholders(recipe, L.placeholderContext(L.loadEntity(), a.flags.for.slice(6)));
  const cmd = recipe.verify || recipe.cli?.probe;
  if (!cmd) die(`recipe "${a.id}" has no verify command`);
  const envs = (recipe.keys || []).map((k) => k.env);
  const args = envs.length ? [L.KEYCHAIN, "env", envs.join(","), "--", "sh", "-c", cmd] : ["-e", `process.exit(require("child_process").spawnSync("sh",["-c",process.argv[1]],{stdio:"inherit"}).status??1)`, cmd];
  return spawnSync(process.execPath, args, { stdio: "inherit" }).status ?? 1;
}

const FIELDS = [["slug", "slug (e.g. databayt)"], ["org.name", "org name"], ["org.domain", "org domain"], ["org.owner", "org owner handle"], ["org.mail.mailboxes", "mailboxes (comma-separated)"],
  ["org.mail.imapHost", "imap host"], ["person.name", "your name"], ["person.handle", "your handle"], ["person.email", "your email"], ["person.login", "your github login"]];
const get = (o, k) => k.split(".").reduce((x, p) => x?.[p], o);
function put(o, k, v) { const ps = k.split("."); const last = ps.pop(); let x = o; for (const p of ps) x = x[p] ??= {}; x[last] = v; }

async function cmdInit(a) {
  const entity = L.loadEntity();
  if (a.flags["from-json"]) Object.assign(entity, JSON.parse(readFileSync(a.flags["from-json"], "utf8")));
  else {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    for (const [k, q] of FIELDS) {
      if (get(entity, k) != null && get(entity, k) !== "") continue;
      const v = (await rl.question(`${q}: `)).trim();
      if (v) put(entity, k, k.endsWith("mailboxes") ? list(v) : v);
    }
    rl.close();
  }
  entity.keychainService ||= entity.slug;
  const p = L.paths().entity; mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(entity, null, 2) + "\n", { mode: 0o600 });
  console.log(`wrote ${p}`);
  return 0;
}

async function main(argv) {
  const a = parseArgs(argv);
  const cmds = { list: cmdList, plan: cmdPlan, status: cmdStatus, doctor: cmdDoctor, record: cmdRecord, verify: cmdVerify, email: cmdEmail, init: cmdInit };
  if (!cmds[a.cmd]) { console.error("usage: account.mjs list|plan|status|record|verify|doctor|email|init"); return a.cmd ? 2 : 0; }
  return cmds[a.cmd](a);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main(process.argv.slice(2)));
