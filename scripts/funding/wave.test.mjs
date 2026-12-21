// node --test scripts/funding/wave.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { approveProposal, audienceOf, brokenHashes, buildProposal, comparePrograms, pickWave, scoreWave, sha256, staleVariants, variantFor } from "./lib.mjs";

const NOW = Date.parse("2026-12-05T00:00:00Z");
const p = (id, o = {}) => ({ id, status: "ELIGIBLE", deadline: null, ladderRung: 3, beneficiary: "DATABAYT", programType: "GRANT", country: "GLOBAL", ...o });

test("pick order: ELIGIBLE first, then deadline soonest with rolling last, rung, beneficiary", () => {
  const list = [
    p("rolling"),
    p("review", { status: "TO_REVIEW", deadline: "2026-12-06T00:00:00Z" }),
    p("late", { deadline: "2027-02-01T00:00:00Z" }),
    p("soon", { deadline: "2026-12-10T00:00:00Z" }),
    p("rung1", { ladderRung: 1 }),
    p("founder", { beneficiary: "FOUNDER" }),
    p("hog", { beneficiary: "HOGWARTS" }),
  ];
  const ids = pickWave(list, { now: NOW }).map((x) => x.id);
  assert.deepEqual(ids, ["soon", "late", "rung1", "hog", "rolling", "founder", "review"]);
});

test("a wave is ten, skips past deadlines, other statuses and programs already taken", () => {
  const list = Array.from({ length: 14 }, (_, i) => p(`p${String(i).padStart(2, "0")}`));
  list.push(p("gone", { deadline: "2026-10-13T00:00:00Z" }), p("no", { status: "NOT_ELIGIBLE" }), p("done", { status: "SUBMITTED" }));
  const got = pickWave(list, { now: NOW, taken: new Set(["p00"]) }).map((x) => x.id);
  assert.equal(got.length, 10);
  assert.ok(!got.some((id) => ["p00", "gone", "no", "done"].includes(id)));
});

test("comparator is a total order (ties break on id)", () => {
  assert.ok(comparePrograms(p("a"), p("b")) < 0);
  assert.equal(comparePrograms(p("a"), p("a")), 0);
});

test("variant by type and country", () => {
  const vs = ["sponsor", "investor", "accelerator", "grant"].flatMap((a) => ["ar", "en"].map((l) => ({ id: `fund-${a}-${l}@1`, audience: a, lang: l, body: "x" })));
  assert.equal(audienceOf("SPONSOR"), "sponsor");
  assert.equal(audienceOf("VC"), "investor");
  assert.equal(audienceOf("INCUBATOR"), "accelerator");
  assert.equal(audienceOf("CREDITS"), "grant");
  assert.equal(variantFor(p("a", { programType: "SPONSOR", country: "SAUDI_ARABIA" }), vs), "fund-sponsor-ar@1");
  assert.equal(variantFor(p("a", { programType: "ACCELERATOR", country: "RWANDA" }), vs), "fund-accelerator-en@1");
  assert.equal(variantFor(p("a", { programType: "GRANT", country: "SUDAN" }), vs.filter((v) => v.id !== "fund-grant-ar@1")), "fund-grant-en@1");
});

test("hashing: sha256 of the body; proposal records it; an edit makes it stale", () => {
  assert.equal(sha256("abc"), createHash("sha256").update("abc").digest("hex"));
  const vs = [{ id: "fund-grant-en@1", audience: "grant", lang: "en", body: "hello {program}" }];
  const prop = buildProposal("f1", [p("a")], vs, new Date("2026-12-05T00:00:00Z"));
  assert.equal(prop.variants[0].bodyHash, sha256("hello {program}"));
  assert.equal(prop.approved, null);
  assert.deepEqual(staleVariants(prop, vs), []);
  assert.deepEqual(staleVariants(prop, [{ ...vs[0], body: "changed" }]), ["fund-grant-en@1"]);
  assert.equal(approveProposal(prop, "abdout").approved.by, "abdout");
});

test("a batch rotates through the active angles of each audience, and skips the inactive ones", () => {
  const v = (angle, active = true) => ({ id: `fund-grant-${angle}-en@1`, audience: "grant", lang: "en", active, body: angle });
  const vs = [v("proof"), v("question"), v("offer", false)];
  const p = (id) => ({ id, programType: "GRANT", country: "RWANDA" });
  const prop = buildProposal("f9", [p("a"), p("b"), p("c")], vs, new Date("2026-12-21T00:00:00Z"));
  assert.deepEqual(prop.rows.map((r) => r.variantId), ["fund-grant-proof-en@1", "fund-grant-question-en@1", "fund-grant-proof-en@1"]);
  assert.equal(variantFor(p("a"), []), null);
});

const TPL = new URL("../../jobs/funding/templates.json", import.meta.url); // jobs/ is gitignored: absent on a clean clone
test("shipped templates: hashes current, <= 90 words, placeholders present", { skip: !existsSync(TPL) }, () => {
  const { variants } = JSON.parse(readFileSync(TPL, "utf8"));
  assert.deepEqual(brokenHashes(variants), []);
  for (const v of variants) {
    assert.ok(v.body.split(/\s+/).length <= 90, v.id);
    assert.ok(v.body.includes("{traction}") && v.body.includes("{ask}") && v.body.includes("{program}"), v.id);
  }
});

test("score counts exact live statuses", () => {
  const prop = { wave: "f1", size: 4, approved: null, rows: ["a", "b", "c", "d"].map((programId) => ({ programId })) };
  const live = new Map([["a", { status: "SUBMITTED" }], ["b", { status: "INTERVIEW" }], ["c", { status: "ELIGIBLE" }]]);
  const s = scoreWave(prop, live, new Date("2026-12-05T00:00:00Z"));
  assert.deepEqual([s.submitted, s.interview, s.accepted, s.rejected, s.claimed, s.missing], [1, 1, 0, 0, 0, 1]);
});
