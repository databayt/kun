// node --test scripts/ad.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { call, parseArgs, plan, renderAds, run, validateBudget } from "./ad.mjs";

const P = (s) => plan(parseArgs(s.split(" ")));
const env = { KUN_MACHINE_TOKEN: "t", KUN_API: "https://x.test" };
const reply = (status, body) => async () => ({ status, ok: status < 400, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
async function go(argv, fetchImpl, extra = {}) {
  const out = [];
  const err = [];
  const code = await run(argv.split(" "), { env, fetchImpl, out: (s) => out.push(s), err: (s) => err.push(s), ...extra });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

test("parseArgs: flags, =, booleans", () => {
  const r = parseArgs(["add", "v1", "--usd=6", "--days", "3", "--json"]);
  assert.deepEqual(r, { cmd: "add", args: ["v1"], opts: { usd: "6", days: "3", json: true } });
  assert.throws(() => parseArgs(["add", "--usd"]), /needs a value/);
});

test("add builds the op body", () => {
  assert.deepEqual(P("add v1 --usd 6 --days 3").body, { op: "add", variantId: "v1", dollars: 6, days: 3 });
  assert.deepEqual(P("on a1").body, { op: "enable", id: "a1" });
  assert.deepEqual(P("off a1").body, { op: "disable", id: "a1" });
  assert.deepEqual(P("budget a1 --usd 10 --days 5").body, { op: "budget", id: "a1", dollars: 10, days: 5 });
  assert.equal(P("remove a1").confirm, true);
  assert.equal(P("list --brand balqalam").path, "/api/machine/social/ads?brand=balqalam");
});

test("bounds", () => {
  assert.deepEqual(validateBudget("50", "30"), { dollars: 50, days: 30 });
  assert.throws(() => validateBudget("51", "3"), /between 1 and 50/);
  assert.throws(() => validateBudget("6.5", "3"), /whole number/);
  assert.throws(() => validateBudget("6", "0"), /between 1 and 30/);
  assert.throws(() => validateBudget("6", "31"), /between 1 and 30/);
  assert.throws(() => validateBudget("2", "3"), /below 1 dollar a day/);
  assert.throws(() => validateBudget(undefined, "3"), /--usd is required/);
  assert.throws(() => P("add --usd 6 --days 3"), /variant id/);
  assert.throws(() => P("nope"), /unknown command/);
});

test("bounds fail with exit 2 before any request", async () => {
  let hit = 0;
  const r = await go("add v1 --usd 99 --days 3", async () => (hit++, reply(200, {})()));
  assert.equal(r.code, 2);
  assert.equal(hit, 0);
  assert.match(r.err, /between 1 and 50/);
});

test("kun's refusal sentence is printed, exit 1", async () => {
  const r = await go("add v1 --usd 6 --days 3", reply(400, { ok: false, error: "Meta refuses Sudan (#2641)" }));
  assert.equal(r.code, 1);
  assert.match(r.err, /Meta refuses Sudan \(#2641\)/);
});

test("404 without a body means not deployed, exit 4; 401 exit 3", async () => {
  assert.equal((await go("list", reply(404, "Not Found"))).code, 4);
  assert.equal((await go("list", reply(401, { error: "no" }))).code, 3);
});

test("list renders and --json passes through", async () => {
  const data = { ok: true, ads: [{ id: "a1", variantId: "v1", state: "active", dollars: 6, days: 3, spent: 1.5, reach: 120, plays: 40, endAt: "2026-12-15T00:00:00Z", text: "مرحبا" }] };
  const t = await go("list", reply(200, data));
  assert.equal(t.code, 0);
  assert.match(t.out, /a1\s+active\s+\$1\.50\/\$6\s+3\s+120\s+40\s+2026-12-15/);
  assert.deepEqual(JSON.parse((await go("numbers --json", reply(200, data))).out), data);
  assert.equal(renderAds({ ads: [] }), "no ads");
});

test("remove asks unless --yes", async () => {
  let hit = 0;
  const f = async () => (hit++, reply(200, { ok: true })());
  assert.equal((await go("remove a1", f, { ask: async () => false })).code, 1);
  assert.equal(hit, 0);
  assert.equal((await go("remove a1", f, { ask: async () => true })).code, 0);
  assert.equal((await go("remove a1 --yes", f)).code, 0);
  assert.equal(hit, 2);
});

test("posts lists only eligible rows and marks existing ads", async () => {
  const f = async (url) =>
    url.includes("/queue")
      ? reply(200, { ok: true, posts: [{ id: "v1", brand: "balqalam", channel: "facebook", text: "a", when: "2026-12-13T10:00:00Z", adEligible: true }, { id: "v2", brand: "balqalam", text: "b", adEligible: false }] })()
      : reply(200, { ok: true, ads: [{ id: "a1", variantId: "v1", state: "paused" }] })();
  const r = await go("posts", f);
  assert.match(r.out, /v1\s+balqalam\s+facebook\s+2026-12-13\s+a1 \(paused\)/);
  assert.doesNotMatch(r.out, /v2/);
});

test("call sends the bearer", async () => {
  let seen;
  await call({ api: "https://x.test", token: "tok", path: "/p", fetchImpl: async (u, o) => ((seen = o), reply(200, { ok: true })()) });
  assert.equal(seen.headers.authorization, "Bearer tok");
});
