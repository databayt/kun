// station-focus.test.mjs — the board scores formulas by the focus a person picked (sub, block, issue). node --test
// A temp mini department (STATION_DEPT_DIR) and a fixtures folder; no network, no gh, nothing written outside tmp.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "station-focus-"))
const fx = path.join(tmp, "fx")
fs.mkdirSync(fx, { recursive: true })
process.env.STATION_DEPT_DIR = path.join(tmp, "departments")
process.env.STATION_FIXTURES = fx
process.env.STATION_TODAY = "2026-12-05"
const st = await import("./station.mjs")
const ctx = { fixtures: fx, today: new Date("2026-12-05T12:00:00") }

const BODY = "\n## Task\nDo it.\n\n## Context\n- x\n\n## References\n- x\n\n## Constraints\n- x\n\n## Deliverable\n- x\n"
const dir = path.join(tmp, "departments", "mini")
fs.mkdirSync(path.join(dir, "formulas"), { recursive: true })
const formula = (id, extra) => {
  const h = { id, label: { en: id, ar: id }, icon: "Star", when: { intent: "x" }, route: "plan", gate: null, slots: {}, drive: 0, weight: 1, role: "next", board: true, record: "none", triggers: { en: ["zzz"], ar: ["ززز"] }, ...extra }
  fs.writeFileSync(path.join(dir, "formulas", id + ".md"), "---\n" + JSON.stringify(h, null, 2) + "\n---\n" + BODY)
}
formula("mini.admit", { label: { en: "Admission desk", ar: "مكتب القبول" }, triggers: { en: ["admission queue"], ar: ["قبول الطلاب"] } })
formula("mini.fees", { label: { en: "Finance desk", ar: "مكتب المالية" }, when: { intent: "finance work" }, triggers: { en: ["fee collection"], ar: ["تحصيل الرسوم"] } })
formula("mini.web", { subs: ["web"], triggers: { en: ["build a page"], ar: ["ابن صفحة"] } })
formula("mini.mob", { subs: ["mobile"], triggers: { en: ["ship the app"], ar: ["اشحن التطبيق"] } })
formula("mini.kw", { triggers: { en: ["fix the android build"], ar: ["أصلح بناء أندرويد"] } }) // no subs header, but an android keyword
fs.writeFileSync(
  path.join(dir, "pack.json"),
  JSON.stringify({
    name: "mini",
    title: "Mini",
    repos: ["hogwarts", "kun"],
    routes: [{ id: "plan" }],
    formula: { en: "## Task" },
    defaultRoute: "plan",
    subs: [
      { name: "web", default: true, keywords: { en: ["web", "frontend"], ar: ["الويب"] } },
      { name: "mobile", keywords: { en: ["mobile", "android"], ar: ["الجوال", "أندرويد"] } },
    ],
    quickActions: [
      { label_en: "Generic quick", label_ar: "سريع", description_en: "d", description_ar: "د", prompt: "Look at {repo} {block} {sub} {issue}." },
      { label_en: "Mobile quick", label_ar: "جوال", description_en: "d", description_ar: "د", prompt: "Mobile thing", subs: ["mobile"] },
      { label_en: "Web only", label_ar: "ويب", description_en: "d", description_ar: "د", prompt: "Web thing", subs: ["web"], route: "plan", icon: "Globe" },
    ],
  }),
)
// the settings menu: tabs that fit the default sub (web), the repo and the block
const tab = (id, when) => ({ id, label: { en: id, ar: id }, source: "src-" + id, ...(when ? { when } : {}) })
fs.writeFileSync(
  path.join(dir, "settings.json"),
  JSON.stringify({
    open: "mob",
    tabs: [tab("mob", { subs: ["mobile"] }), tab("web", { subs: ["web"], repos: ["hogwarts"] }), tab("pick", { blocks: "any" }), tab("all")],
    sentence: { en: "", ar: "" },
    choices: {},
    jobs: [{ key: "hermes:j1", label: { en: "J", ar: "ع" }, subs: null, repos: ["hogwarts"], confirm: null }],
  }),
)
const board = (input = {}) => st.board(ctx, "mini", { repo: "hogwarts", ...input })
const ids = (r) => r.options.map((o) => o.id)

test("no focus: formulas only, in the order they had, with kind formula and prompt null", () => {
  const r = board()
  assert.equal(r.options.length, 3)
  assert.ok(r.options.every((o) => o.kind === "formula" && o.prompt === null))
  assert.ok(r.options.every((o) => o.why.length === 0))
  // an empty focus is no focus
  const strip = ({ ms, ...rest }) => rest // ms is the only moving part
  assert.deepEqual(strip(board({ sub: "", block: "", issue: "", issueTitle: "" })), strip(r), "empty strings change nothing")
})

test("--block admission vs --block finance gives a different top", () => {
  const a = board({ block: "admission" })
  const f = board({ block: "finance" })
  assert.equal(a.options[0].id, "mini.admit")
  assert.equal(f.options[0].id, "mini.fees")
  assert.notDeepEqual(ids(a), ids(f))
  assert.ok(a.options[0].why.includes("block: admission"))
  assert.equal(a.options[0].set.block, "admission")
  assert.ok(f.options[0].why.includes("block: finance"))
})

test("--sub web drops the formulas tagged for another sub and lifts the web one", () => {
  const r = board({ sub: "web" })
  assert.ok(!ids(r).includes("mini.mob"))
  assert.equal(r.options[0].id, "mini.web")
  assert.deepEqual(r.options[0].why, ["sub: web"])
  const m = board({ sub: "mobile" })
  assert.ok(!ids(m).includes("mini.web"))
  assert.ok(ids(m).includes("mini.mob"))
})

test("a sub keyword in a trigger counts when the header has no subs", () => {
  const r = board({ sub: "mobile" })
  const kw = r.options.find((o) => o.id === "mini.kw")
  assert.ok(kw, "mini.kw is on the board")
  assert.ok(kw.why.includes("sub: mobile"))
})

test("an Arabic issue title lifts the formula whose Arabic triggers match", () => {
  const r = board({ issue: "databayt/hogwarts#485", issueTitle: "مشكلة في تحصيل الرسوم الشهرية", issueLabels: "dept:mini,bug" })
  assert.equal(r.options[0].id, "mini.fees")
  assert.ok(r.options[0].why.includes("issue: hogwarts#485"))
  assert.equal(r.options[0].set.issue_url, "https://github.com/databayt/hogwarts/issues/485")
  assert.equal(r.options[0].score, 2.4) // one phrase hit = 0.6 x weight 4
})

test("two phrase hits in the issue count as the whole signal", () => {
  const r = board({ issue: "hogwarts#7", issueTitle: "Fee collection is broken, and the Finance desk is asking", issueLabels: "" })
  assert.equal(r.options[0].id, "mini.fees")
  // trigger "fee collection" + label "Finance desk" + (intent is not a phrase)
  assert.equal(r.options[0].score, 4)
})

test("a sprint task that points at the focus issue is the sprint signal plus the issue signal", () => {
  fs.writeFileSync(path.join(fx, "sprint.json"), JSON.stringify({ sprints: [{ number: 3, title: "S3", start: "2026-12-01", end: "2026-12-14", tasks: [{ id: "t1", dept: "mini", repo: "hogwarts", issue: "hogwarts#485", formula: "mini.web", state: "open", title: "x" }] }] }))
  try {
    const r = board({ issue: "databayt/hogwarts#485" })
    assert.equal(r.options[0].id, "mini.web")
    assert.equal(r.options[0].score, 7) // sprint 3 + issue 4
    assert.ok(r.options[0].why.some((w) => w.startsWith("sprint: t1")))
    assert.ok(r.options[0].why.includes("issue: hogwarts#485"))
    const other = board({ issue: "hogwarts#999" })
    assert.ok(!other.options.some((o) => o.why.some((w) => w.startsWith("issue:"))))
  } finally {
    fs.rmSync(path.join(fx, "sprint.json"))
  }
})

test("a quick action ranks when no formula has a signal, and its prompt is filled", () => {
  const r = board({ block: "attendance", issue: "databayt/hogwarts#12" })
  const q = r.options.find((o) => o.kind === "quick")
  assert.ok(q, "a quick action is on the board")
  assert.equal(q.role, "start")
  assert.equal(q.icon, "Circle")
  assert.equal(q.route, "plan")
  assert.equal(q.score, 0.1)
  assert.ok(q.id.startsWith("quick.mini."))
  assert.ok(!/\{(repo|block|sub|issue)\}/.test(q.prompt), "no quick prompt shows an unfilled variable")
  // with the sub picked too, every variable fills and the generic action can show
  const full = board({ sub: "web", block: "attendance", issue: "databayt/hogwarts#12" })
  const g = full.options.find((o) => o.prompt?.startsWith("Look at"))
  if (g) assert.equal(g.prompt, "Look at hogwarts attendance web databayt/hogwarts#12.")
  // formulas with a real signal outrank a quick action
  const s = board({ block: "admission" })
  assert.equal(s.options[0].kind, "formula")
})

test("quick actions obey their subs filter and take the sub signal", () => {
  const w = board({ sub: "web" })
  assert.ok(!w.options.some((o) => o.prompt === "Mobile thing"))
  const web = w.options.find((o) => o.prompt === "Web thing")
  assert.ok(web && web.icon === "Globe")
  assert.deepEqual(web.why, ["sub: web"])
})

test("match: sub and block narrow the formulas", () => {
  assert.equal(st.match(ctx, "mini", "ship the app", "", { sub: "mobile" }).id, "mini.mob")
  assert.equal(st.match(ctx, "mini", "ship the app", "", { sub: "web" }).id, null)
  assert.equal(st.match(ctx, "mini", "ship the app", "").id, "mini.mob")
})

test("fill: the focus fills the slots sub, block, block.path, issue, issue.title", () => {
  fs.writeFileSync(path.join(fx, "blocks.json"), JSON.stringify({ hogwarts: { admission: { path: "src/components/school-dashboard/admission" } } }))
  const slots = { sub: { context: "sub" }, block: { context: "block" }, path: { context: "block.path" }, issue: { context: "issue" }, title: { context: "issue.title" } }
  fs.writeFileSync(
    path.join(dir, "formulas", "mini.slots.md"),
    "---\n" + JSON.stringify({ id: "mini.slots", label: { en: "s", ar: "s" }, icon: "Star", when: { intent: "x" }, route: "plan", gate: null, slots, drive: 0, weight: 1, role: "next", board: false, record: "none", triggers: { en: ["q"], ar: ["ق"] } }) + "\n---\n\n## Task\n{{sub}}|{{block}}|{{path}}|{{issue}}|{{title}}\n\n## Context\n- x\n\n## References\n- x\n\n## Constraints\n- x\n\n## Deliverable\n- x\n",
  )
  const r = st.fill(ctx, "mini", "mini.slots", { repo: "hogwarts", sub: "web", block: "admission", issue: "databayt/hogwarts#485", issueTitle: "Fix intake" })
  assert.match(r.prompt, /web\|admission\|src\/components\/school-dashboard\/admission\|databayt\/hogwarts#485\|Fix intake/)
  assert.deepEqual(r.missing, [])
  const none = st.fill(ctx, "mini", "mini.slots", { repo: "hogwarts" })
  assert.deepEqual(none.missing, ["block", "issue", "path", "sub", "title"])
  fs.rmSync(path.join(dir, "formulas", "mini.slots.md"))
})

test("lint: subs and blocks must be string lists and a sub must exist in the pack", () => {
  assert.deepEqual(st.lintExtras({ subs: ["web"], blocks: ["admission"] }, { subs: new Set(["web"]) }), [])
  assert.equal(st.lintExtras({ subs: ["ghost"] }, { subs: new Set(["web"]) }).length, 1)
  assert.equal(st.lintExtras({ subs: "web" }).length, 1)
  assert.equal(st.lintExtras({ blocks: [1] }).length, 1)
  assert.deepEqual(st.lintExtras({}), [])
})

test("settings: the default sub filters the tabs, open falls to the first visible one, and no when or jobs show", () => {
  const r = st.settings(ctx, "mini", { repo: "hogwarts" })
  assert.deepEqual(r.tabs.map((x) => x.id), ["web", "all"])
  assert.equal(r.open, "web", "open mob is hidden, the first visible tab opens")
  assert.ok(!("jobs" in r) && r.tabs.every((x) => !("when" in x)))
  assert.deepEqual(st.settings(ctx, "mini", { repo: "kun" }).tabs.map((x) => x.id), ["all"])
  assert.deepEqual(st.settings(ctx, "mini", { repo: "hogwarts", sub: "mobile" }).tabs.map((x) => x.id), ["mob", "all"])
})

test("settings: blocks any adds its tab only when a block is picked", () => {
  assert.deepEqual(st.settings(ctx, "mini", { repo: "hogwarts", block: "b" }).tabs.map((x) => x.id), ["web", "pick", "all"])
})

test("settings --all: every tab with its when, and the jobs", () => {
  const r = st.settings(ctx, "mini", { repo: "kun", all: true })
  assert.deepEqual(r.tabs.map((x) => [x.id, x.when]), [["mob", { subs: ["mobile"] }], ["web", { subs: ["web"], repos: ["hogwarts"] }], ["pick", { blocks: "any" }], ["all", null]])
  assert.equal(r.open, "mob")
  assert.deepEqual(r.jobs, [{ key: "hermes:j1", label: { en: "J", ar: "ع" }, subs: null, repos: ["hogwarts"], confirm: null }])
})

test("lint: a mini department with a default sub, when and jobs passes the settings checks", () => {
  const errs = st.lint("mini").filter((m) => /settings\.json|pack\.subs/.test(m))
  assert.deepEqual(errs, [])
})
