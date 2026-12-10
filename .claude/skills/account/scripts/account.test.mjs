import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, copyFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadRecipe, loadRecipes, fillPlaceholders, placeholderContext, buildPlan, renderPlan, looksSecret, matchRecipe, doctorFindings, recordRow, parseArgs } from "./account.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fx = join(here, "fixtures");
const json = (f) => JSON.parse(readFileSync(join(fx, f), "utf8"));
const entity = json("entity.json");
const ledger = json("ledger.json");
const recipes = join(fx, "recipes");
const cli = (args, env = {}) => spawnSync(process.execPath, [join(here, "account.mjs"), ...args], { encoding: "utf8", env: { ...process.env, KUN_ACCOUNTS_DIR: recipes, KUN_ENTITY: join(fx, "entity.json"), ...env } });

test("fillPlaceholders fills known keys and reports missing ones", () => {
  const ctx = placeholderContext(entity);
  const miss = new Set();
  assert.equal(fillPlaceholders("{org.domain} / {person.handle}", ctx, miss), "acme.test / beep");
  const miss2 = new Set();
  assert.equal(fillPlaceholders("x@{org.domain}", placeholderContext({ org: {} }), miss2), "x@{org.domain}");
  assert.deepEqual([...miss2], ["org.domain"]);
  assert.equal(fillPlaceholders("${SHELL_VAR} {unknown.key}", ctx), "${SHELL_VAR} {unknown.key}");
});

test("plan warns 'fill entity.json: org.domain' when the entity lacks it", () => {
  const p = buildPlan(loadRecipe("widget", recipes), { person: entity.person }, { forTarget: "person" });
  assert.ok(p.warnings.includes("fill entity.json: org.domain"));
  assert.match(renderPlan(p), /set domain \{org\.domain\}/);
});

test("plan renders gates with the required prefixes", () => {
  const text = renderPlan(buildPlan(loadRecipe("widget", recipes), entity, { forTarget: "person" }));
  assert.match(text, /\[YOU\] tick the CAPTCHA and press submit yourself/);
  assert.match(text, /\[YOU\] give the SMS code/);
  assert.match(text, /\[YOU\] approve payment — stop/);
  assert.match(text, /route through \/approve/);
  assert.match(text, /printf %s "\$V" \| node .*keychain\.mjs set WIDGET_KEY/);
  assert.match(renderPlan(buildPlan(loadRecipe("gadget", recipes), entity)), /\[OWNER\] approve the request/);
});

test("owner check: org account by a non-owner starts with [OWNER]; the owner does not", () => {
  const r = loadRecipe("widget", recipes);
  const notOwner = buildPlan(r, entity, { forTarget: "org" });
  assert.match(notOwner.sections[0].title, /^\[OWNER\] only the org owner creates org accounts/);
  const owner = buildPlan(r, { ...entity, org: { ...entity.org, owner: "beep" } }, { forTarget: "org" });
  assert.doesNotMatch(owner.sections[0].title, /OWNER/);
  assert.doesNotMatch(buildPlan(r, entity, { forTarget: "person" }).sections[0].title, /OWNER/);
});

test("ledger check says login, not signup, when a row exists", () => {
  const p = buildPlan(loadRecipe("widget", recipes), entity, { ledger, ids: ["widget", "gadget"] });
  assert.match(renderPlan(p), /login, not signup/);
});

test("looksSecret flags tokens and passes pointers", () => {
  for (const s of ["sk" + "-abcdefgh12345678", "gh" + "p_abcdefgh1234", "github" + "_pat_11AAA", "xo" + "xb-123-456", "AK" + "IAABCDEFGHIJKL", "EA" + "AGm0PX4ZCpsBA1234", "password=hunter2", "a".repeat(10) + "0123456789abcdef0123456789abcdef", "Zm9vYmFyMTIzNDU2Nzg5MGFiY2RlZmdoaWprbG1ub3A="])
    assert.ok(looksSecret(s), s);
  for (const s of ["acme/WIDGET_KEY", "privateemail-imap/hi@acme.test", "org", "Collections subscription active", "databayt/MOMO_SUBSCRIPTION_KEY"])
    assert.ok(!looksSecret(s), s);
});

test("matchRecipe: explicit, exact, then longest prefix", () => {
  const ids = ["widget", "tiktok", "tiktok-ads"];
  assert.equal(matchRecipe({ service: "x", recipe: "widget" }, ids), "widget");
  assert.equal(matchRecipe({ service: "widget" }, ids), "widget");
  assert.equal(matchRecipe({ service: "tiktok-ads-mkan" }, ids), "tiktok-ads");
  assert.equal(matchRecipe({ service: "orphan-svc" }, ids), null);
});

test("doctor finds the duplicate, the orphan row and a due renewal", () => {
  const f = doctorFindings(ledger, loadRecipes(recipes), { now: new Date("2026-12-10") });
  assert.ok(f.some((x) => x.code === "duplicate" && /widget/.test(x.msg)));
  assert.ok(f.some((x) => x.code === "no-recipe" && /orphan-svc/.test(x.msg)));
  assert.ok(f.some((x) => x.code === "renewal"));
  assert.ok(!f.some((x) => x.code === "schema"));
  const bad = doctorFindings([], [{ id: "bad", title: "Bad" }]);
  assert.ok(bad.some((x) => x.code === "schema" && /category/.test(x.msg)));
  assert.ok(doctorFindings(ledger, [], { hasPointer: () => false }).some((x) => x.code === "pointer"));
});

test("recordRow refuses secrets, upserts otherwise", () => {
  assert.equal(recordRow([], "widget", { notes: "token sk" + "-abcdefgh12345678" }, null).refused, true);
  assert.equal(recordRow([], "widget", { keychain: "acme/password=abc" }, null).refused, true);
  const r = recordRow([], "widget", { owner: "org", keychain: "acme/K,acme/L", "used-by": "app" }, loadRecipe("widget", recipes), new Date("2026-12-10"));
  assert.equal(r.created, true);
  assert.equal(r.row.createdAt, "2026-12-10");
  assert.deepEqual(r.row.keychain, ["acme/K", "acme/L"]);
  const again = recordRow(r.ledger, "widget", { notes: "n" }, null);
  assert.equal(again.ledger.length, 1);
  assert.equal(again.row.notes, "n");
  assert.equal(again.row.createdAt, "2026-12-10");
});

test("CLI record exits 2 on a secret and leaves the ledger alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "acct-"));
  const led = join(dir, "accounts.json"); writeFileSync(led, "[]");
  const r = cli(["record", "widget", "--owner", "org", "--notes", "gh" + "p_abcdefgh12345678"], { KUN_LEDGER: led });
  assert.equal(r.status, 2);
  assert.equal(readFileSync(led, "utf8"), "[]");
  const ok = cli(["record", "widget", "--owner", "org", "--keychain", "acme/WIDGET_KEY"], { KUN_LEDGER: led });
  assert.equal(ok.status, 0);
  assert.equal(JSON.parse(readFileSync(led, "utf8"))[0].recipe, "widget");
});

test("CLI plan --json and list work against fixtures", () => {
  const p = JSON.parse(cli(["plan", "widget", "--json"]).stdout);
  assert.equal(p.id, "widget");
  assert.match(cli(["list"]).stdout, /gadget/);
  assert.equal(cli(["plan", "nope"]).status, 1);
});

test("parseArgs: flags with values and booleans", () => {
  const a = parseArgs(["record", "x", "--owner", "org", "--json", "--notes=a b"]);
  assert.deepEqual([a.cmd, a.id, a.flags.owner, a.flags.json, a.flags.notes], ["record", "x", "org", true, "a b"]);
});
