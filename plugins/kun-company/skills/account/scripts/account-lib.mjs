// account-lib.mjs — pure helpers for account.mjs (recipes, placeholders, plan, doctor). Zero deps.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const KUN = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
export const KEYCHAIN = join(KUN, ".claude/scripts/keychain.mjs");
const HOME = () => process.env.HOME || homedir();

export const paths = () => ({
  recipes: process.env.KUN_ACCOUNTS_DIR || join(KUN, ".claude/accounts/services"),
  entity: process.env.KUN_ENTITY || join(HOME(), ".claude/state/entity.json"),
  ledger: process.env.KUN_LEDGER || join(HOME(), ".claude/accounts.json"),
});

const readJson = (p, fallback) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return fallback; } };
export const loadEntity = (p = paths().entity) => readJson(p, {});
export const loadLedger = (p = paths().ledger) => { const l = readJson(p, []); return Array.isArray(l) ? l : []; };

export function loadRecipe(id, dir = paths().recipes) {
  const f = join(dir, `${id}.json`);
  if (!existsSync(f)) return null;
  return readJson(f, null);
}
export function loadRecipes(dir = paths().recipes) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".json")).sort()
    .map((f) => ({ ...(readJson(join(dir, f), null) || { id: f.slice(0, -5), _broken: true }), _file: f.slice(0, -5) }));
}

// ── placeholders ───────────────────────────────────────────────
export function placeholderContext(entity = {}, brandId = null) {
  const b = brandId ? (entity.brands || []).find((x) => x.id === brandId) : null;
  return {
    "org.name": entity.org?.name, "org.domain": entity.org?.domain, "org.mailbox": entity.org?.mail?.mailboxes?.[0],
    "person.name": entity.person?.name, "person.handle": entity.person?.handle, "person.email": entity.person?.email,
    brand: b?.name, "brand.handle": b?.handle,
  };
}

// Replaces known {keys}; unknown or unfilled ones stay as written and are recorded in `missing`.
export function fillPlaceholders(value, ctx, missing = new Set()) {
  if (typeof value === "string") {
    return value.replace(/\{([a-z]+(?:\.[a-z]+)?)\}/g, (m, k) => {
      if (!(k in ctx)) return m;
      if (ctx[k] == null || ctx[k] === "") { missing.add(k); return m; }
      return ctx[k];
    });
  }
  if (Array.isArray(value)) return value.map((v) => fillPlaceholders(v, ctx, missing));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillPlaceholders(v, ctx, missing)]));
  return value;
}

// ── ledger matching ────────────────────────────────────────────
export function matchRecipe(row, ids) {
  if (row.recipe && ids.includes(row.recipe)) return row.recipe;
  if (ids.includes(row.service)) return row.service;
  const pre = ids.filter((id) => row.service.startsWith(id + "-")).sort((a, b) => b.length - a.length);
  return pre[0] || null;
}
export const rowFor = (id, ledger, ids = [id]) => ledger.find((r) => matchRecipe(r, ids) === id) || null;

// ── plan ───────────────────────────────────────────────────────
const GATES = {
  captcha: "[YOU] tick the CAPTCHA and press submit yourself",
  sms: "[YOU] give the SMS code",
  payment: "[YOU] approve payment — stop",
  kyc: "[YOU] identity verification (KYC) — stop; a person completes it",
  "public-post": "route through /approve (a public post needs the human gate)",
  "owner-approval": "[OWNER] approve the request",
  "anti-bot": "[YOU] clear the anti-bot check yourself",
};
export const gateLine = (g) => GATES[g] || `[YOU] gate "${g}" — stop and ask`;

const IDENTITY = {
  "org-alias": (c) => `org alias mailbox ${c["org.mailbox"] || "{org.mailbox}"}`,
  "person-mail": (c) => `person mail ${c["person.email"] || "{person.email}"}`,
  google: () => "sign in with Google (the org Google account)",
  phone: () => "a phone number — [YOU] provide it",
};

export function buildPlan(recipe, entity = {}, { forTarget = null, ledger = [], ids = null } = {}) {
  const target = forTarget || (recipe.owners?.includes("org") ? "org" : recipe.owners?.[0] || "person");
  const brandId = target.startsWith("brand:") ? target.slice(6) : null;
  const ctx = placeholderContext(entity, brandId);
  const missing = new Set();
  const r = fillPlaceholders(recipe, ctx, missing);
  const sections = [];
  const add = (title, items = []) => sections.push({ title, items });

  const orgOwned = target === "org" || brandId;
  if (orgOwned && entity.person?.handle && entity.org?.owner && entity.person.handle !== entity.org.owner) {
    add("[OWNER] only the org owner creates org accounts — send a request");
  }
  const row = rowFor(r.id, ledger, ids || [r.id]);
  add("Ledger check", [row ? `already recorded (${row.service}) — login, not signup` : "no ledger row — proceed"]);
  const idf = IDENTITY[r.identity] ? IDENTITY[r.identity](ctx) : r.identity;
  const gates = [...(r.signup?.gates || [])];
  if (r.cost === "paid" && !gates.includes("payment")) gates.push("payment");
  add(`Signup as ${target} with ${idf}`, [
    ...(r.signup?.url ? [`open ${r.signup.url}`] : []), ...(r.signup?.steps || []), ...gates.map(gateLine),
  ]);
  if (r.login) add(`Login (${r.login.method}${r.login.adapter ? `, adapter ${r.login.adapter}` : ""})`, r.login.steps || []);
  for (const k of r.keys || []) {
    add(`Key ${k.env} (${k.how || "page"})`, [
      ...(k.url ? [`get it at ${k.url}`] : []), ...(k.adapter ? [`adapter: ${k.adapter}`] : []), ...(k.steps || []),
      `printf %s "$V" | node ${KEYCHAIN} set ${k.env}`,
    ]);
  }
  if (r.cli) add(`CLI ${r.cli.name}`, [r.cli.install && `install: ${r.cli.install}`, r.cli.login && `login: ${r.cli.login}`, r.cli.probe && `probe: ${r.cli.probe}`].filter(Boolean));
  if (r.mcp) add(`MCP ${r.mcp.name}`, r.mcp.note ? [r.mcp.note] : []);
  if (r.share && r.share.method !== "none") add(`Share (${r.share.method})`, r.share.steps || []);
  const ptrs = (r.keys || []).map((k) => `${entity.keychainService || entity.slug || "kun"}/${k.env}`).join(",");
  const script = join(KUN, ".claude/skills/account/scripts/account.mjs");
  const record = `node ${script} record ${r.id} --owner ${target} --keychain ${ptrs} --used-by "" --notes ""`;
  const verify = `node ${script} verify ${r.id}`;
  add("Record", [record]);
  add("Verify", [verify]);
  return { id: r.id, title: r.title, target, warnings: [...missing].sort().map((k) => `fill entity.json: ${k}`), sections, record, verify };
}

export function renderPlan(plan) {
  const out = [`# ${plan.title} — plan for ${plan.target}`, ...plan.warnings.map((w) => `! ${w}`), ""];
  let n = 0;
  for (const s of plan.sections) {
    const owner = s.title.startsWith("[OWNER]");
    out.push(owner ? s.title : `${n++}) ${s.title}`);
    for (const i of s.items) out.push(`   - ${i}`);
  }
  return out.join("\n");
}

// ── secrets guard ──────────────────────────────────────────────
const SECRET_RES = [/sk-[A-Za-z0-9_-]{8,}/, /ghp_[A-Za-z0-9]{8,}/, /github_pat_/, /xox[abprs]-/, /AKIA[0-9A-Z]{8,}/, /EAA[A-Za-z0-9]{12,}/, /password\s*=/i, /\b[0-9a-f]{32,}\b/i];
export function looksSecret(v) {
  const s = String(v ?? "");
  if (SECRET_RES.some((re) => re.test(s))) return true;
  return (s.match(/[A-Za-z0-9+=_-]{32,}/g) || []).some((t) => /\d/.test(t) && /[A-Za-z]/.test(t) && /[a-z]/.test(t));
}

// ── doctor ─────────────────────────────────────────────────────
export function validateRecipe(r) {
  const miss = [];
  for (const k of ["id", "title", "category", "url", "owners", "identity", "cost", "signup"]) if (r[k] == null || r[k] === "") miss.push(k);
  if (!r.verify && !r.cli?.probe) miss.push("verify|cli.probe");
  if (!Array.isArray(r.gotchas)) miss.push("gotchas");
  if (r._file && r.id && r._file !== r.id) miss.push("id=filename");
  return miss;
}
export const daysUntil = (date, now = new Date()) => Math.ceil((new Date(date) - now) / 86400000);

export function doctorFindings(ledger, recipes, { now = new Date(), hasPointer = null } = {}) {
  const f = []; const ids = recipes.map((r) => r.id);
  const seen = {};
  for (const r of ledger) seen[r.service] = (seen[r.service] || 0) + 1;
  for (const [s, n] of Object.entries(seen)) if (n > 1) f.push({ level: "error", code: "duplicate", msg: `ledger service "${s}" appears ${n} times` });
  for (const r of ledger) if (!matchRecipe(r, ids)) f.push({ level: "warn", code: "no-recipe", msg: `ledger row "${r.service}" has no recipe` });
  for (const r of recipes) { const m = validateRecipe(r); if (m.length) f.push({ level: "error", code: "schema", msg: `recipe "${r.id}" missing: ${m.join(", ")}` }); }
  for (const r of ledger) {
    if (r.renewAt && daysUntil(r.renewAt, now) <= 30) f.push({ level: "warn", code: "renewal", msg: `"${r.service}" renews ${r.renewAt} (${daysUntil(r.renewAt, now)}d)` });
    if (hasPointer) for (const p of r.keychain || []) if (!hasPointer(p)) f.push({ level: "warn", code: "pointer", msg: `"${r.service}" keychain pointer missing: ${p}` });
  }
  return f;
}
