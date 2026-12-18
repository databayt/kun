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
    "org.name": entity.org?.name, "org.domain": entity.org?.domain, "org.mailbox": entity.org?.mailbox || entity.org?.mail?.mailboxes?.[0],
    "person.name": entity.person?.name, "person.handle": entity.person?.handle, "person.email": entity.person?.email,
    brand: b?.id, BRAND: b ? b.id.toUpperCase().replace(/[^A-Z0-9]/g, "_") : undefined,
    "brand.id": b?.id, "brand.name": b?.name, "brand.handle": b?.handle,
  };
}

// Replaces known {keys}; unknown or unfilled ones stay as written and are recorded in `missing`.
export function fillPlaceholders(value, ctx, missing = new Set()) {
  if (typeof value === "string") {
    return value.replace(/\{([A-Za-z]+(?:\.[a-z]+)?)\}/g, (m, k) => {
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
// owner: "person" | "org" | "brand:<id>" (the --for target). A brand target only matches its own rows.
export function matchRecipe(row, ids) {
  if (row.recipe && ids.includes(row.recipe)) return row.recipe;
  if (ids.includes(row.service)) return row.service;
  const pre = ids.filter((id) => row.service.startsWith(id + "-")).sort((a, b) => b.length - a.length);
  return pre[0] || null;
}
export function rowFor(id, ledger, ids = [id], target = null) {
  const brand = target && target.startsWith("brand:") ? target.slice(6) : null;
  if (brand) {
    return ledger.find((r) => (r.recipe === id && r.owner === `brand:${brand}`) || r.service === `${id}-${brand}` || (r.service.startsWith(`${id}-`) && r.service.endsWith(`-${brand}`) && matchRecipe(r, ids) === id)) || null;
  }
  const mine = ledger.filter((r) => matchRecipe(r, ids) === id && !String(r.owner || "").startsWith("brand:"));
  return mine.find((r) => r.service === id) || mine[0] || null;
}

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
export const gateLine = (g, owner = null) =>
  g === "owner-approval" && owner ? `[OWNER ${owner}] approve the request` : GATES[g] || `[YOU] gate "${g}" — stop and ask`;

// The address a signup uses: brand alias, person alias, or the org mailbox.
export function resolveIdentityAddress(entity = {}, target = "org") {
  const dom = entity.org?.domain;
  if (target.startsWith("brand:")) return dom ? `${target.slice(6)}@${dom}` : null;
  if (target === "person") return entity.person?.handle && dom ? `${entity.person.handle}@${dom}` : null;
  return entity.org?.mailbox || entity.org?.mail?.mailboxes?.[0] || null;
}

// The mailbox that hosts a given alias target: departments/brands on the first, members on the second (email.md).
export function aliasMailbox(entity = {}, target = "org") {
  const b = entity.org?.mail?.mailboxes || [];
  return target === "person" ? b[1] || b[0] || null : b[0] || null;
}
// Can a machine read mail sent to this address? Only the org's own domain through its IMAP host, or a listed mailbox.
export function hasReader(entity = {}, address) {
  if (!address) return false;
  const dom = address.split("@")[1]?.toLowerCase();
  const boxes = (entity.org?.mail?.mailboxes || []).map((x) => x.toLowerCase());
  return boxes.includes(address.toLowerCase()) || (!!entity.org?.mail?.imapHost && !!dom && dom === String(entity.org?.domain || "").toLowerCase());
}

const IDENTITY = {
  "org-alias": (c, addr) => `org alias ${addr || c["org.mailbox"] || "{org.mailbox}"}`,
  "person-mail": (c) => `person mail ${c["person.email"] || "{person.email}"}`,
  google: () => "sign in with Google (the org Google account)",
  phone: () => "a phone number — [YOU] provide it",
};

export function buildPlan(recipe, entity = {}, { forTarget = null, ledger = [], ids = null } = {}) {
  const target = forTarget || (recipe.owners?.includes("org") ? "org" : recipe.owners?.[0] || "person");
  const brandId = target.startsWith("brand:") ? target.slice(6) : null;
  const ctx = placeholderContext(entity, brandId);
  const owner = entity.org?.owner || null;
  const runnerIsOwner = !!owner && entity.person?.handle === owner;
  if (recipe.identity === "org-alias") { const a = resolveIdentityAddress(entity, target); if (a) ctx["org.mailbox"] = a; }
  const missing = new Set();
  const r = fillPlaceholders(recipe, ctx, missing);
  const sections = [];
  const add = (title, items = []) => sections.push({ title, items });

  const orgOwned = target === "org" || brandId;
  if (orgOwned && entity.person?.handle && owner && !runnerIsOwner) {
    add(`[OWNER ${owner}] only the org owner creates org accounts — send a request`);
  }
  for (const need of r.needs || []) {
    const have = rowFor(need, ledger, ids || [r.id], brandId ? "org" : target);
    if (!have) sections.push({ title: `Needs first: ${need} (run plan ${need})`, items: [], pre: true });
  }
  const row = rowFor(r.id, ledger, ids || [r.id], target);
  add("Ledger check", [row ? `already recorded (${row.service}) — login, not signup` : "no ledger row — proceed"]);
  const addr = r.identity === "org-alias" ? resolveIdentityAddress(entity, target) : null;
  const idf = IDENTITY[r.identity] ? IDENTITY[r.identity](ctx, addr) : r.identity;
  let gates = [...(r.signup?.gates || [])];
  if (r.cost === "paid" && !gates.includes("payment")) gates.push("payment");
  if (runnerIsOwner) gates = gates.filter((g) => g !== "owner-approval");
  const signupAddr = r.identity === "org-alias" ? addr : r.identity === "person-mail" ? entity.person?.email : null;
  const mailLines = [];
  if (signupAddr) {
    if (hasReader(entity, signupAddr)) {
      mailLines.push(`read the confirmation code/link: bash ~/kun/.claude/scripts/mail-code.sh --imap ${aliasMailbox(entity, target === "org" ? "org" : target === "person" ? "person" : "brand") || signupAddr} --to ${signupAddr} --wait 180`);
    } else {
      mailLines.push(`[YOU] read the confirmation code/link from ${signupAddr} and give it (no mail reader is configured for that address)`);
    }
  }
  add(`Signup as ${target} with ${idf}`, [
    ...(r.signup?.url ? [`open ${r.signup.url}`] : []), ...(r.signup?.steps || []), ...gates.map((g) => gateLine(g, owner)), ...mailLines,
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
  const record = `node ${script} record ${r.id} --owner ${target} --keychain ${ptrs} --used-by "<repo .env or Worker that consumes the key>" --notes "<what it is for>"`;
  const verify = `node ${script} verify ${r.id}`;
  add("Record", [record]);
  add("Verify", [verify]);
  if (r.proof) add("Proof (the real test)", [r.proof]);
  return { id: r.id, title: r.title, target, address: addr, warnings: [...missing].sort().map((k) => `fill entity.json: ${k}`), sections, record, verify };
}

export function renderPlan(plan) {
  const out = [`# ${plan.title} — plan for ${plan.target}`, ...plan.warnings.map((w) => `! ${w}`), ""];
  let n = 0;
  for (const s of plan.sections) {
    const owner = s.title.startsWith("[OWNER");
    out.push(owner ? s.title : s.pre ? `0b) ${s.title}` : `${n++}) ${s.title}`);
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

// ── keychain pointers ──────────────────────────────────────────
// "svc/acct (note)" -> { service, account }; "svc" alone -> { service, account: null } (any account).
export function parsePointer(p) {
  const t = String(p ?? "").replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (!t) return null;
  const i = t.indexOf("/");
  if (i < 0) return { service: t, account: null };
  if (i === 0 || i === t.length - 1) return null;
  return { service: t.slice(0, i), account: t.slice(i + 1) };
}

// ── email plan (no network) ────────────────────────────────────
export const ALIAS_CAP = 10;
const localOf = (a) => String(a).split("@")[0].toLowerCase();

// Which aliases a set of members/departments needs, on which mailbox, and where a mailbox would pass the cap.
export function emailPlan(entity = {}, machines = [], ledger = [], { members = null, departments = null } = {}) {
  const dom = entity.org?.domain;
  const boxes = entity.org?.mail?.mailboxes || [];
  const boxLocals = new Set(boxes.map(localOf));
  const deptList = departments || [...new Set([...(entity.departments || []), ...machines.flatMap((m) => m.departments || (m.department ? [m.department] : []))])];
  const memList = members || machines.map((m) => m.login).filter(Boolean);
  // existing aliases per mailbox: recorded rows (recipe namecheap-alias) naming the mailbox, plus "x@" tokens in a legacy aliases row
  const existing = Object.fromEntries(boxes.map((b) => [b, new Set()]));
  for (const r of ledger) {
    const isNew = r.recipe === "namecheap-alias" || r.service.startsWith("namecheap-alias-");
    const isLegacy = /^namecheap-.*alias/.test(r.service) && !isNew;
    if (!isNew && !isLegacy) continue;
    const text = `${r.owner || ""} ${r.notes || ""}`.toLowerCase();
    if (isNew) {
      const local = r.service.startsWith("namecheap-alias-") ? r.service.slice("namecheap-alias-".length) : null;
      const box = boxes.find((b) => text.includes(b.toLowerCase()) || text.includes(`${localOf(b)}@`)) || null;
      if (local && box) existing[box].add(local.toLowerCase());
    } else {
      for (const m of text.matchAll(/([\w.+-]+)@/g)) if (!boxLocals.has(m[1])) existing[boxes[0]]?.add(m[1]);
    }
  }
  const all = new Set(Object.values(existing).flatMap((x) => [...x]));
  const rows = [];
  const add = (kind, name, mailbox) => {
    const local = name.toLowerCase();
    const address = dom ? `${local}@${dom}` : `${local}@{org.domain}`;
    const state = boxLocals.has(local) ? "is-a-mailbox" : all.has(local) ? "exists" : "needed";
    rows.push({ kind, address, mailbox: mailbox || null, state });
  };
  for (const d of deptList) add("department", d, boxes[0]);
  for (const m of memList) add("member", m, boxes[1] || boxes[0]);
  const usage = boxes.map((b) => {
    const have = existing[b].size;
    const need = rows.filter((r) => r.mailbox === b && r.state === "needed").length;
    return { mailbox: b, existing: have, needed: need, total: have + need, cap: ALIAS_CAP, over: have + need > ALIAS_CAP };
  });
  return { rows, usage };
}

export function renderEmailPlan(plan) {
  const out = ["# email plan — aliases needed", ""];
  for (const r of plan.rows) out.push(`${r.state.padEnd(12)} ${r.kind.padEnd(10)} ${r.address.padEnd(28)} on ${r.mailbox || "(no mailbox in entity.json)"}`);
  out.push("");
  for (const u of plan.usage) out.push(`${u.over ? "OVER CAP " : "ok       "} ${u.mailbox}: ${u.existing} existing + ${u.needed} needed = ${u.total} / ${u.cap}${u.over ? " — ask before buying another mailbox slot (payment gate)" : ""}`);
  const todo = plan.rows.filter((r) => r.state === "needed");
  if (todo.length) out.push("", `create in the panel (org owner's Mac, vault Chrome), then record each: account.mjs record namecheap-alias-<local> --owner person|org --notes "alias on <mailbox>"`);
  return out.join("\n");
}
