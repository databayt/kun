// sprint-gen.test.mjs — run: node --test .claude/scripts/sprint-gen.test.mjs
// Sub-sprint planning (databayt/kun#376): --from-json, --from-talk with a fake model, and the `next` path.
// The older golden cases stay in `node .claude/scripts/sprint-gen.mjs --test`.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { runJoin, runPlanSub, runPlan, toSubSprint, checkSubSprint, pendingSubs, subPlanPrompt } from "./sprint-gen.mjs"
import { makeCtx, saveSprints, loadSprints, lintSprints, fakeGh } from "./sprint.mjs"

const mk = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sprint-gen-sub-"))
  const w = (rel, v) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), typeof v === "string" ? v : JSON.stringify(v, null, 2) + "\n")
  }
  w("departments/team.json", { departments: ["sales", "marketing"], people: [{ login: "aseel", name: "A", departments: ["sales"], github: null }] })
  w("departments/sprint-policy.json", { next_sprint_within_days: 2 })
  w("docs/NORTH-STAR.md", "# NS\n\n---\n\n## Metric\n\nPaying schools.\n\n---\n\nx\n")
  w(".claude/engine.json", { jobs: { "sub-tick": { subs: ["sales.outreach"] } } })
  w("departments/sprint.json", {
    sprints: [
      { number: 3, title: "Sprint 3", start: "2026-12-06", end: "2026-12-19", goal: { en: "Three", ar: "ثلاثة" }, goals: [], tasks: [] },
      { number: 4, title: "Sprint 4", start: "2026-12-20", end: "2027-01-02", goal: { en: "Four", ar: "أربعة" }, goals: [], tasks: [] },
    ],
  })
  const ctx = { root, mctx: makeCtx(root), gh: fakeGh(), today: () => "2026-12-12", nowMs: () => Date.parse("2026-12-12T12:00:00Z"), claude: () => "{}", linkOk: async () => true, search: () => [], aware: () => "", stateFile: path.join(root, "s.json"), ledger: () => {} }
  return { root, ctx, w }
}
const SUB = {
  goal: { en: "Reach ten schools", ar: "الوصول إلى عشر مدارس" },
  dod: ["Ten schools reached"],
  metrics: ["replies per week"],
  epics: [{ id: "e1", title: "Warm list", goal: "A list worth calling" }],
  stories: [{ id: "st1", epic: "e1", title: "Rank the list", dod: ["Ranked by fit"] }],
  tasks: [
    { key: "rank", story: "st1", repo: "hogwarts", title: "Rank the leads by fit", dod: ["A ranked list exists"], owner: "aseel", points: 2, priority: "P1" },
    { key: "call", story: "st1", repo: "hogwarts", title: "Call the top three schools", points: 1, priority: "P0", after: ["rank"] },
  ],
}

test("toSubSprint prefixes ids, maps after, and fills number, sub and dates", () => {
  const sp = toSubSprint(SUB, { number: 3, sub: "sales.outreach", start: "2026-12-06", end: "2026-12-19" })
  assert.equal(sp.tasks[0].id, "s3-sales-outreach-rank")
  assert.deepEqual(sp.tasks[1].after, ["s3-sales-outreach-rank"])
  assert.equal(sp.tasks[0].dept, "sales")
  assert.equal(sp.sub, "sales.outreach")
})
test("from-json validates and inserts without a model call; a second insert is a no-op", async () => {
  const { root, ctx, w } = mk()
  w("sub.json", SUB)
  const r = await runPlanSub(ctx, { sub: "sales.outreach", fromJson: path.join(root, "sub.json"), sprint: "3" })
  assert.equal(r.action, "planned", JSON.stringify(r))
  const doc = loadSprints(root)
  assert.equal(doc.sprints.length, 3)
  assert.deepEqual(lintSprints(doc, ctx.mctx), [])
  const again = await runPlanSub(ctx, { sub: "sales.outreach", fromJson: path.join(root, "sub.json"), sprint: "3" })
  assert.equal(again.action, "none")
})
test("from-json refuses a story that names no epic, and writes nothing", async () => {
  const { root, ctx, w } = mk()
  w("bad.json", { ...SUB, stories: [{ id: "st1", epic: "zzz", title: "x", dod: [] }] })
  const r = await runPlanSub(ctx, { sub: "sales.outreach", fromJson: path.join(root, "bad.json"), sprint: "3" })
  assert.equal(r.action, "refused")
  assert.ok(r.errors.some((e) => /epic zzz/.test(e)), JSON.stringify(r.errors))
  assert.equal(loadSprints(root).sprints.length, 2)
})
test("from-json --dry-run writes nothing", async () => {
  const { root, ctx, w } = mk()
  w("sub.json", SUB)
  const r = await runPlanSub(ctx, { sub: "sales.outreach", fromJson: path.join(root, "sub.json"), sprint: "3", dryRun: true })
  assert.equal(r.action, "dry-run")
  assert.equal(loadSprints(root).sprints.length, 2)
})
test("from-talk makes one model call, retries once with the errors, then inserts", async () => {
  const { root, ctx, w } = mk()
  w("notes.md", "We talked about reaching schools by phone this sprint.")
  const prompts = []
  const replies = [JSON.stringify({ ...SUB, stories: [{ id: "st1", epic: "nope", title: "x", dod: [] }] }), JSON.stringify(SUB)]
  ctx.claude = (p) => (prompts.push(p), replies[Math.min(prompts.length - 1, 1)])
  const r = await runPlanSub(ctx, { sub: "sales.outreach", fromTalk: path.join(root, "notes.md"), sprint: "3" })
  assert.equal(r.action, "planned", JSON.stringify(r))
  assert.equal(prompts.length, 2)
  assert.match(prompts[0], /reaching schools by phone/)
  assert.match(prompts[1], /epic nope/)
})
test("a bad --sub is refused", async () => {
  const { ctx } = mk()
  assert.equal((await runPlanSub(ctx, { sub: "outreach", fromJson: "x" })).action, "refused")
})
test("next: seeded enrolled sub-sprints are planned instead of a flat company sprint; none seeded is a no-op", async () => {
  const { root, ctx } = mk()
  ctx.today = () => "2026-12-19"
  let calls = 0
  ctx.claude = () => (calls++, JSON.stringify({ tasks: SUB.tasks }))
  const doc = loadSprints(root)
  doc.sprints.push({ number: 4, sub: "sales.outreach", title: "S4", start: "2026-12-20", end: "2027-01-02", goal: SUB.goal, goals: [], dod: SUB.dod, metrics: SUB.metrics, epics: SUB.epics, stories: SUB.stories, tasks: [] })
  doc.sprints.push({ number: 4, sub: "marketing.social", title: "S4m", start: "2026-12-20", end: "2027-01-02", goal: SUB.goal, goals: [], dod: SUB.dod, metrics: [], epics: SUB.epics, stories: SUB.stories, tasks: [] })
  saveSprints(root, doc)
  assert.deepEqual(pendingSubs(loadSprints(root), doc.sprints[1], root).map((s) => s.sub), ["sales.outreach"])
  const r = await runPlan(ctx, { sprint: "next" })
  assert.equal(r.action, "planned", JSON.stringify(r))
  assert.equal(calls, 1)
  const after = loadSprints(root)
  assert.equal(after.sprints.find((s) => s.sub === "sales.outreach").tasks.length, 2)
  assert.equal(after.sprints.find((s) => !s.sub && s.number === 4).tasks.length, 0)
  const r2 = await runPlan(ctx, { sprint: "next" })
  assert.equal(r2.action, "none")
  assert.equal(calls, 1)
})
test("subPlanPrompt carries the talk and the shape; checkSubSprint flags an unknown after", () => {
  const { ctx } = mk()
  const base = { number: 3, sub: "sales.outreach", start: "2026-12-06", end: "2026-12-19" }
  const p = subPlanPrompt({ base, notes: "NOTES-HERE", st: { formulas: [], team: { people: [] }, northStar: "" } })
  assert.match(p, /NOTES-HERE/)
  assert.match(p, /"epics"/)
  const sp = toSubSprint({ ...SUB, tasks: [{ ...SUB.tasks[0], after: ["ghost"] }] }, base)
  const errs = checkSubSprint(ctx, { sprints: [{ number: 3, start: "2026-12-06", end: "2026-12-19", tasks: [] }] }, sp)
  assert.ok(errs.some((e) => /after ghost/.test(e)), JSON.stringify(errs))
})

test("join: a filed issue goes into its sub's running sprint once, under one story; the rest is left out with a reason", async () => {
  const { root, ctx, w } = mk()
  w("sub.json", SUB)
  await runPlanSub(ctx, { sub: "sales.outreach", fromJson: path.join(root, "sub.json"), sprint: "3" })
  const row = (n, o = {}) => ({ sub: "sales.outreach", issue: "hogwarts#" + n, title: "Call school " + n, owner: "aseel", points: 1, priority: "P2", ...o })
  w("rows.json", [row(1), row(2, { human: false }), row(3, { owner: "nobody" }), row(4, { sub: "marketing.social" }), row(1), row(5, { issue: "x" })])
  const file = path.join(root, "rows.json")
  assert.equal(runJoin(ctx, { fromJson: file, dryRun: true }).added.length, 2)
  assert.equal(loadSprints(root).sprints[2].tasks.length, 2, "a dry run writes nothing")
  const r = runJoin(ctx, { fromJson: file })
  assert.deepEqual(r.added.map((x) => x.issue), ["hogwarts#1", "hogwarts#2"])
  assert.match(r.skipped.map((x) => x.reason).join("|"), /owner nobody.*\|marketing.social has no sprint today\|already in a sprint\|issue must look like/)
  const doc = loadSprints(root)
  const sp = doc.sprints.find((s) => s.sub === "sales.outreach")
  assert.deepEqual([sp.epics.length, sp.stories.length, sp.tasks.length], [2, 2, 4])
  // A person does it unless the file says otherwise.
  assert.deepEqual(sp.tasks.slice(2).map((t) => t.gate), ["human", undefined])
  assert.deepEqual(lintSprints(doc, ctx.mctx), [])
  assert.equal(runJoin(ctx, { fromJson: file }).added.length, 0)
})
