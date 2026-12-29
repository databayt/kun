// Tests for the film issue, work orders and submit. Run: node --test .claude/skills/produce/scripts/produce.test.mjs
// No network, no real project: PRODUCE_HOME is a temp folder, and PRODUCE_STUB_DIR (see the header of produce.mjs)
// replaces gh, the CDN uploader and station — gh/upload calls are logged to <dir>/gh.log and <dir>/upload.log,
// station's answer comes from <dir>/station.json.
import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

const PRODUCE = join(dirname(fileURLToPath(import.meta.url)), "produce.mjs")
const root = mkdtempSync(join(tmpdir(), "produce-test-"))
const HOME = join(root, "projects"), STUB = join(root, "stub")
mkdirSync(STUB, { recursive: true })
const env = { ...process.env, PRODUCE_HOME: HOME, PRODUCE_STUB_DIR: STUB, KUN_LOGIN: "tester" }
const run = (...args) => spawnSync("node", [PRODUCE, ...args], { encoding: "utf8", env })
const ghLog = () => (existsSync(join(STUB, "gh.log")) ? readFileSync(join(STUB, "gh.log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [])
const upLog = () => (existsSync(join(STUB, "upload.log")) ? readFileSync(join(STUB, "upload.log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [])
const project = (id) => JSON.parse(readFileSync(join(HOME, id, "project.json"), "utf8"))

const init = run("init", "--brand", "hogwarts", "--category", "intro", "--subject", "test", "--lang", "ar")
assert.equal(init.status, 0, init.stderr)
const ID = JSON.parse(init.stdout).id
// a request with the public list price in it: the issue may carry it (only commission terms are refused)
const req = join(HOME, ID, "01-brief/request.json")
writeFileSync(req, JSON.stringify({ ...JSON.parse(readFileSync(req, "utf8")), audience: "School owners", objective: "Book a trial at 24 SAR per student", viewing: "mobile-first" }))
const ref = join(root, "script.md")
writeFileSync(ref, "# script")
writeFileSync(join(STUB, "station.json"), JSON.stringify({
  id: "video.order.blender", route: "do", record: "issue", missing: [], redirected_from: null,
  prompt: `## Task\nBuild the classroom scene.\n\n## Context\n- Film: ${ID}\n\n## References\n- Script: https://cdn.databayt.org/work/${ID}/ref/script.md`,
  uploads: [{ local: ref, key: `work/${ID}/ref/script.md`, url: `https://cdn.databayt.org/work/${ID}/ref/script.md` }, { local: join(root, "absent.json"), key: `work/${ID}/ref/absent.json`, url: "https://cdn.databayt.org/x" }],
}))

test("issue draft: body sections, kun block last, list price shown, nothing written", () => {
  const r = run("issue", ID)
  assert.equal(r.status, 0, r.stderr)
  for (const h of ["## Brief", "## Versions", "## Stages", "## Gates", "## Work orders"]) assert.ok(r.stdout.includes(h), h)
  assert.ok(r.stdout.includes("labels: dept:video, P2, film"))
  assert.equal((r.stdout.match(/^- \[[ x]\] \d\d /gm) ?? []).length, 14)
  for (const g of ["script", "look", "version", "publish"]) assert.ok(r.stdout.includes(`] ${g} — `), g)
  assert.ok(r.stdout.split("## Stages")[0].includes("Book a trial at 24 SAR per student"), "the public list price is allowed in the brief")
  assert.equal(r.stdout.trim().split("\n").at(-1), `<!-- kun: repos=kun; items=skill:produce; film=${ID} -->`)
  assert.equal(project(ID).issue, null)
  assert.equal(ghLog().length, 0)
})

test("order refuses without the film issue, and never creates in draft", () => {
  const draft = run("order", ID, "video.order.blender", "--to", "sedon", "--set", "scene=the classroom scene")
  assert.equal(draft.status, 0, draft.stderr)
  assert.ok(draft.stdout.includes("DRAFT"))
  assert.ok(draft.stdout.includes("title: Blender scene: the classroom scene — "))
  assert.ok(draft.stdout.includes("labels: dept:video, P2, for:sedon, rate:5"), "the formula weight becomes a rate label")
  assert.ok(draft.stdout.includes("[ABSENT: would be skipped]"))
  assert.ok(draft.stdout.includes(`film=${ID}; formula=video.order.blender; weight=5`))
  assert.ok(draft.stdout.includes("items=skill:blender"))
  assert.equal(ghLog().length, 0)
  assert.equal(upLog().length, 0)
  const create = run("order", ID, "video.order.blender", "--to", "sedon", "--create")
  assert.notEqual(create.status, 0)
  assert.match(create.stderr, /no film issue yet/)
})

test("order: a phone number in the brief warns in a draft and refuses --create", () => {
  const stub = JSON.parse(readFileSync(join(STUB, "station.json"), "utf8"))
  writeFileSync(join(STUB, "station.json"), JSON.stringify({ ...stub, prompt: stub.prompt + "\nCall the owner on +249 91 234 5678." }))
  try {
    const draft = run("order", ID, "video.order.blender", "--to", "sedon", "--set", "scene=x")
    assert.equal(draft.status, 0, draft.stderr)
    assert.match(draft.stderr, /produce: warning — It has a phone number.*--create would refuse/)
    const create = run("order", ID, "video.order.blender", "--to", "sedon", "--set", "scene=x", "--create")
    assert.notEqual(create.status, 0)
    assert.match(create.stderr, /refusing to create: It has a phone number/)
    assert.equal(ghLog().length, 0)
  } finally { writeFileSync(join(STUB, "station.json"), JSON.stringify(stub)) }
})

test("order refuses missing slots and non-issue formulas", () => {
  writeFileSync(join(STUB, "station.json"), JSON.stringify({ id: "x", prompt: "p", record: "issue", missing: ["scene"], route: "do" }))
  let r = run("order", ID, "video.order.blender", "--to", "sedon")
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /needs: scene/)
  writeFileSync(join(STUB, "station.json"), JSON.stringify({ id: "x", prompt: "p", record: "none", missing: [], route: "do" }))
  r = run("order", ID, "video.film.plan", "--to", "sedon")
  assert.match(r.stderr, /not a work order/)
})

test("film issue --create, then order --create, then submit --create (all stubbed)", () => {
  writeFileSync(join(STUB, "station.json"), JSON.stringify({
    id: "video.order.blender", route: "do", record: "issue", missing: [], redirected_from: null,
    prompt: `## Task\nBuild it.\n\n## Context\n- Film: ${ID}`,
    uploads: [{ local: ref, key: `work/${ID}/ref/script.md`, url: `https://cdn.databayt.org/work/${ID}/ref/script.md` }, { local: join(root, "absent.json"), key: `work/${ID}/ref/absent.json`, url: "u" }],
  }))
  let r = run("issue", ID, "--create")
  assert.equal(r.status, 0, r.stderr)
  assert.equal(project(ID).issue, "databayt/kun#100")
  assert.ok(ghLog().some((a) => a[0] === "issue" && a[1] === "create" && a.includes("film")))

  r = run("order", ID, "video.order.blender", "--to", "sedon", "--set", "scene=the classroom scene", "--after", "#5", "--create")
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stderr, /absent/)
  assert.deepEqual(upLog().map((u) => u.key), [`work/${ID}/ref/script.md`])
  const o = project(ID).orders
  assert.equal(o.length, 1)
  assert.equal(o[0].issue, "databayt/kun#101")
  assert.equal(o[0].to, "sedon")
  const edit = ghLog().filter((a) => a[1] === "edit").at(-1)
  assert.ok(edit[edit.indexOf("--body") + 1].includes("- [ ] #101 Blender scene — sedon"))

  // submit: the receipt layout the app and the API read
  const file = join(root, "scene one.blend")
  writeFileSync(file, "blend")
  writeFileSync(join(STUB, "issue-view.json"), JSON.stringify({ title: "t", state: "OPEN", labels: [], body: `x\n<!-- kun: repos=hogwarts; items=skill:blender; film=${ID}; formula=video.order.blender; weight=5 -->` }))
  const draft = run("submit", "databayt/kun#101", file, "--summary", "built it", "--next", "render it")
  assert.equal(draft.status, 0, draft.stderr)
  assert.ok(draft.stdout.includes("DRAFT"))
  const before = upLog().length
  assert.equal(before, 1)
  assert.ok(draft.stdout.includes(`work/${ID}/101/scene one.blend`))
  assert.ok(draft.stdout.includes("<!-- kun:receipt -->"))
  assert.ok(draft.stdout.includes("Formula: video.order.blender"))
  assert.ok(draft.stdout.includes("**Next**\nrender it"))
  assert.ok(/\*\*Hashes \(sha256\)\*\*\n- [0-9a-f]{64}  https:/.test(draft.stdout))
  const made = run("submit", "databayt/kun#101", file, "--summary", "built it", "--create")
  assert.equal(made.status, 0, made.stderr)
  assert.equal(upLog().length, before + 1)
  const calls = ghLog()
  assert.ok(calls.some((a) => a[1] === "comment" && a[a.indexOf("--body") + 1].startsWith("<!-- kun:receipt -->")))
  assert.ok(calls.some((a) => a.includes("--add-label") && a.includes("status:review")))
})

test("advance and approve comment on the film issue; a gh failure never fails them", () => {
  const f = join(HOME, ID, "02-research/product-research.md")
  writeFileSync(f, "r")
  const n = ghLog().length
  let r = run("advance", ID, "research", "--file", f)
  assert.equal(r.status, 0, r.stderr)
  const added = ghLog().slice(n)
  const c = added.find((a) => a[1] === "comment")
  assert.match(c[c.indexOf("--body") + 1], /^advance: research · 02-research\/product-research\.md · sha [0-9a-f]{16} · by tester$/)
  r = run("approve", ID, "--gate", "look", "--version", project(ID).version, "--by", "abdout")
  assert.equal(r.status, 0, r.stderr)
  assert.ok(ghLog().some((a) => a[1] === "comment" && a[a.indexOf("--body") + 1] === `approved: look · ${project(ID).version} · by abdout`))
  assert.equal(project(ID).stages.research.by, "tester")
  // no gh at all: still exits 0
  const noGh = spawnSync(process.execPath, [PRODUCE, "advance", ID, "research", "--file", f], { encoding: "utf8", env: { ...env, PRODUCE_STUB_DIR: "", PATH: "/nonexistent" } })
  assert.equal(noGh.status, 0, noGh.stderr)
  assert.match(noGh.stderr, /gh\) is not installed|spawn|warning/)
})

test("status: contributors and --json with issue and orders", () => {
  const r = run("status", ID)
  assert.match(r.stdout, /contributors:/)
  assert.match(r.stdout, /sedon\s+work order Blender scene/)
  const j = JSON.parse(run("status", ID, "--json").stdout)
  assert.equal(j.issue, "databayt/kun#100")
  assert.equal(j.orders.length, 1)
  assert.ok(j.contributors.some((c) => c.who === "abdout"))
})

test("a prompt with the list price is not refused; one stating a commission is", () => {
  const withPrice = { id: "video.order.script", route: "do", record: "issue", missing: [], prompt: `## Task\nWrite it. Film: ${ID}\n\n## Context\n- Price: 24 SAR per student per year` }
  writeFileSync(join(STUB, "station.json"), JSON.stringify(withPrice))
  let r = run("order", ID, "video.order.script", "--to", "huwaida", "--set", "scene=the whole film")
  assert.equal(r.status, 0, r.stderr)
  assert.ok(r.stdout.includes("24 SAR per student per year"))
  assert.ok(!/refus|warning/.test(r.stderr))
  const n = ghLog().length
  r = run("order", ID, "video.order.script", "--to", "huwaida", "--set", "scene=x", "--create")
  assert.equal(r.status, 0, r.stderr)
  assert.equal(ghLog().length > n, true)
  for (const text of ["Agent keeps a commission of 10%", "عمولة المبيعات", "a revenue share applies", "10% of first-year revenue"]) {
    writeFileSync(join(STUB, "station.json"), JSON.stringify({ ...withPrice, prompt: `## Task\n${text} ${ID}` }))
    const c = ghLog().length
    r = run("order", ID, "video.order.script", "--to", "huwaida", "--set", "scene=x", "--create")
    assert.notEqual(r.status, 0, text)
    assert.match(r.stderr, /commission or revenue share/)
    assert.equal(ghLog().length, c)
  }
})

test("issue --sync ticks the lines of closed work orders (draft shows it too)", () => {
  const orders = project(ID).orders
  const closed = orders[0].issue.split("#").pop()
  writeFileSync(join(STUB, `issue-view-${closed}.json`), JSON.stringify({ state: "CLOSED" }))
  const draft = run("issue", ID)
  assert.ok(draft.stdout.includes(`- [x] #${closed} Blender scene — sedon`), draft.stdout.split("## Work orders")[1])
  const open = orders.find((o) => o.issue.split("#").pop() !== closed)
  if (open) assert.ok(draft.stdout.includes(`- [ ] #${open.issue.split("#").pop()} `))
  const before = ghLog().length
  assert.equal(run("issue", ID, "--sync").status, 0)
  const edit = ghLog().slice(before).filter((a) => a[1] === "edit").at(-1)
  assert.ok(edit[edit.indexOf("--body") + 1].includes(`- [x] #${closed} Blender scene — sedon`))
  assert.equal(project(ID).orders[0].closed, true)
  // a failing gh view keeps the last known state instead of unticking
  writeFileSync(join(STUB, `issue-view-${closed}.json`), "not json")
  assert.ok(run("issue", ID).stdout.includes(`- [x] #${closed} `))
})

test("order pins the film: station fills THAT project, not the first open one", () => {
  const home = join(root, "pin-projects"), stub = join(root, "pin-stub"), fx = join(root, "pin-fx")
  const e = { ...env, PRODUCE_HOME: home, PRODUCE_STUB_DIR: stub, STATION_FIXTURES: fx, STATION_TODAY: "2026-11-23" }
  const sp = (...a) => spawnSync(process.execPath, [PRODUCE, ...a], { encoding: "utf8", env: e })
  const made = sp("init", "--brand", "hogwarts", "--category", "intro", "--subject", "pinned", "--lang", "ar")
  assert.equal(made.status, 0, made.stderr)
  const pid = JSON.parse(made.stdout).id
  mkdirSync(fx, { recursive: true })
  const fxSrc = join(dirname(PRODUCE), "..", "..", "..", "scripts", "station.fixtures", "two-open")
  for (const f of ["argv.json", "brand-kit.json", "issues.json", "markets.json"]) writeFileSync(join(fx, f), readFileSync(join(fxSrc, f)))
  const [first, second] = JSON.parse(readFileSync(join(fxSrc, "projects.json"), "utf8"))
  writeFileSync(join(fx, "projects.json"), JSON.stringify([first, { ...second, id: pid }]))
  const r = sp("order", pid, "video.order.blender", "--to", "sedon", "--set", "scene=the classroom scene")
  assert.equal(r.status, 0, r.stderr)
  assert.ok(r.stdout.includes(`Film: ${pid}`))
  assert.ok(r.stdout.includes(`work/${pid}/ref/`))
  assert.ok(!r.stdout.includes(first.id), "the other open film never leaks in")
})

test("a missing aws or gh gives one friendly line", () => {
  const bin = join(root, "bin")
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, "gh"), "#!/bin/sh\ncase \"$2\" in view) echo '{\"title\":\"t\",\"body\":\"\",\"state\":\"OPEN\",\"labels\":[]}';; esac\nexit 0\n", { mode: 0o755 })
  const file = join(root, "a.txt")
  writeFileSync(file, "x")
  const e = { ...env, PRODUCE_STUB_DIR: "", PATH: bin }
  const r = spawnSync(process.execPath, [PRODUCE, "submit", "databayt/kun#101", file, "--create"], { encoding: "utf8", env: e })
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /produce: the AWS CLI \(aws\) is not installed or not on PATH/)
  assert.equal(r.stderr.trim().split("\n").length, 1, r.stderr)
})

// ---- source video: from-reference --voiceover, status --json, list --json -------------------------------------
const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { encoding: "utf8" }).status === 0 && spawnSync("ffprobe", ["-version"], { encoding: "utf8" }).status === 0
test("from-reference --voiceover: 48 kHz mono wav per variant, voice source in the ledger, transcript kept", { skip: !hasFfmpeg && "ffmpeg not installed" }, () => {
  const home = join(root, "src-projects"), bin = join(root, "src-bin")
  mkdirSync(bin, { recursive: true })
  // a stand-in for mlx_whisper: writes a one-line transcript.srt into --output-dir
  writeFileSync(join(bin, "mlx_whisper"), "#!/bin/sh\nwhile [ $# -gt 0 ]; do [ \"$1\" = \"--output-dir\" ] && d=\"$2\"; shift; done\nprintf '1\\n00:00:00,000 --> 00:00:01,500\\nhello there\\n\\n' > \"$d/transcript.srt\"\n", { mode: 0o755 })
  const e = { ...env, PRODUCE_HOME: home, PATH: `${bin}:${process.env.PATH}` }
  const sp = (...a) => spawnSync(process.execPath, [PRODUCE, ...a], { encoding: "utf8", env: e })
  const video = join(root, "source.mp4")
  const mk = spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=3", "-shortest", "-pix_fmt", "yuv420p", video], { encoding: "utf8" })
  assert.equal(mk.status, 0, mk.stderr)

  // one variant: no --variant needed
  const one = JSON.parse(sp("init", "--brand", "hogwarts", "--category", "intro", "--subject", "one", "--lang", "ar", "--markets", "sd").stdout).id
  const r = sp("from-reference", one, video, "--voiceover")
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  assert.deepEqual(out.voiceover.map((v) => [v.variant, v.file]), [["sd-ar", "07-audio/voiceover/sd-ar.wav"]])
  assert.ok(Math.abs(out.voiceover[0].durationSec - 3) < 0.2, String(out.voiceover[0].durationSec))
  const wav = join(home, one, "07-audio/voiceover/sd-ar.wav")
  const pr = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=sample_rate,channels", "-of", "csv=p=0", wav], { encoding: "utf8" })
  assert.equal(pr.stdout.trim(), "48000,1")
  const p = JSON.parse(readFileSync(join(home, one, "project.json"), "utf8"))
  assert.equal(p.voice["sd-ar"].kind, "source-video")
  assert.equal(p.voice["sd-ar"].source, "02-research/reference/video.mp4")
  assert.equal(p.voice["sd-ar"].sampleRate, 48000)
  assert.equal(p.stages.research.status, "seeded")
  assert.ok(readFileSync(join(home, one, "03-script/script.md"), "utf8").includes("hello there"), "the transcript still seeds the script")
  assert.ok(readFileSync(join(home, one, "03-script/script.md"), "utf8").includes("07-audio/voiceover/sd-ar.wav"), "the script names its voice source")

  // without the flag nothing is extracted
  const plain = JSON.parse(sp("init", "--brand", "hogwarts", "--category", "intro", "--subject", "plain", "--lang", "ar").stdout).id
  const q = sp("from-reference", plain, video)
  assert.equal(q.status, 0, q.stderr)
  assert.equal(JSON.parse(q.stdout).voiceover, undefined)
  assert.equal(existsSync(join(home, plain, "07-audio/voiceover/ar.wav")), false)

  // two variants: --variant picks one, --all writes both, neither is an error that names them
  const two = JSON.parse(sp("init", "--brand", "hogwarts", "--category", "intro", "--subject", "two", "--lang", "ar", "--markets", "sd,sa").stdout).id
  const amb = sp("from-reference", two, video, "--voiceover")
  assert.notEqual(amb.status, 0)
  assert.match(amb.stderr, /--variant <v> or --all/)
  assert.equal(existsSync(join(home, two, "02-research/reference/video.mp4")), false, "nothing is copied before the variant is known")
  const pick = sp("from-reference", two, video, "--voiceover", "--variant", "sa-ar")
  assert.equal(pick.status, 0, pick.stderr)
  assert.equal(existsSync(join(home, two, "07-audio/voiceover/sa-ar.wav")), true)
  assert.equal(existsSync(join(home, two, "07-audio/voiceover/sd-ar.wav")), false)
  const all = sp("from-reference", two, video, "--voiceover", "--all")
  assert.equal(all.status, 0, all.stderr)
  assert.equal(existsSync(join(home, two, "07-audio/voiceover/sd-ar.wav")), true)

  // a file with no audio is refused, not recorded
  const silent = join(root, "silent.mp4")
  spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=1", "-pix_fmt", "yuv420p", silent])
  const none = sp("from-reference", plain, silent, "--voiceover")
  assert.notEqual(none.status, 0)
})

test("status --json: stage list, variant grid, gates, next, urls, and the shot-list and asset-manifest paths", () => {
  const home = join(root, "st-projects")
  const e = { ...env, PRODUCE_HOME: home }
  const sp = (...a) => spawnSync(process.execPath, [PRODUCE, ...a], { encoding: "utf8", env: e })
  const id = JSON.parse(sp("init", "--brand", "hogwarts", "--identity", "balqalam", "--category", "intro", "--subject", "strip", "--lang", "ar", "--markets", "sd").stdout).id
  const j = JSON.parse(sp("status", id, "--json").stdout)
  // the original keys survive
  for (const k of ["id", "title", "status", "version", "issue", "orders", "stages", "gates", "contributors"]) assert.ok(k in j, k)
  assert.equal(j.stage_list.length, 14)
  assert.deepEqual(j.stage_list.map((s) => s.key), ["request", "research", "brief", "script", "storyboard", "assets", "visual", "audio", "edit", "render", "qa", "approval", "cdn", "publish"])
  assert.deepEqual([j.stage_list[0].status, j.stage_list[1].status], ["done", "todo"])
  assert.equal(j.stage_list.find((s) => s.key === "render").per_variant, true)
  assert.equal(j.identity, "balqalam")
  assert.deepEqual(j.variants.map((v) => [v.id, v.market, v.lang]), [["sd-ar", "sd", "ar"]])
  assert.deepEqual(Object.keys(j.variants[0].stages), ["audio", "edit", "render", "qa", "approval", "cdn", "publish"])
  assert.equal(j.variants[0].stages.render, "todo")
  assert.equal(j.next, "research")
  assert.deepEqual(Object.keys(j.gates), ["script", "look", "version", "publish"])
  assert.equal(j.urls.length, 1)
  assert.match(j.urls[0].url, /^https:\/\/cdn\.databayt\.org\/hogwarts\/video\/introduction\/strip\/sd-ar\/fb-9x16\.mp4/)
  assert.equal(j.paths.shot_list, join(home, id, "04-storyboard/shot-list.json"))
  assert.equal(j.paths.asset_manifest, join(home, id, "05-assets/asset-manifest.json"))
  assert.deepEqual([j.files.shot_list, j.files.asset_manifest, j.files.script], [true, false, false])
  // advancing a variant stage shows in the grid
  const f = join(home, id, "02-research/product-research.md")
  writeFileSync(f, "r")
  assert.equal(sp("advance", id, "research", "--file", f).status, 0)
  assert.equal(JSON.parse(sp("status", id, "--json").stdout).next, "brief")
})

test("list --json: an array, newest first, filtered by --repo, empty when there are none", () => {
  const empty = JSON.parse(spawnSync(process.execPath, [PRODUCE, "list", "--json"], { encoding: "utf8", env: { ...env, PRODUCE_HOME: join(root, "nothing-here") } }).stdout)
  assert.deepEqual(empty, [])
  const home = join(root, "st-projects")
  const sp = (...a) => spawnSync(process.execPath, [PRODUCE, ...a], { encoding: "utf8", env: { ...env, PRODUCE_HOME: home } })
  const all = JSON.parse(sp("list", "--json").stdout)
  assert.ok(all.length >= 1)
  for (const k of ["id", "title", "brand", "category", "version", "status", "next", "focus", "variants", "identity", "dir"]) assert.ok(k in all[0], k)
  assert.equal(JSON.parse(sp("list", "--json", "--repo", "hogwarts").stdout).length, all.length)
  assert.deepEqual(JSON.parse(sp("list", "--json", "--repo", "mkan").stdout), [])
})

// What Machine's film mirror sends to kun (databayt/machine#214): without these two fields the voice knows a film's stage
// and its gates, and not when it last moved or what is on the CDN.
test("list --json: a film says when it last changed and which versions are on the CDN", () => {
  const home = join(root, "list-versions")
  const sp = (...a) => spawnSync(process.execPath, [PRODUCE, ...a], { encoding: "utf8", env: { ...env, PRODUCE_HOME: home } })
  const id = JSON.parse(sp("init", "--brand", "hogwarts", "--category", "intro", "--subject", "mirror", "--lang", "ar", "--markets", "sd,sa").stdout).id
  const row = () => JSON.parse(sp("list", "--json").stdout).find((x) => x.id === id)
  const file = join(home, id, "project.json")
  const p = JSON.parse(readFileSync(file, "utf8"))
  // a new film: every version listed, none shipped, no address; the last change is the last thing the ledger recorded
  const fresh = row()
  assert.deepEqual(fresh.versions, p.variants.map((v) => ({ id: v.id, shipped: false })))
  assert.equal(fresh.versions.length, 2)
  assert.equal(fresh.updatedAt, [p.createdAt, ...Object.values(p.stages).map((x) => x.at)].sort().pop())
  // one version on the CDN, the other failed its verify: only the first is shipped and carries the master's address
  const [a, b] = p.variants.map((v) => v.id)
  p.variantStages = { [a]: { cdn: { status: "done", file: `cdn:x/${a}`, at: "2026-12-20T10:00:00.000Z" } }, [b]: { cdn: { status: "failed", file: `cdn:x/${b}`, at: "2026-12-19T10:00:00.000Z" } } }
  p.cdn = { variants: { [a]: { urls: { mp4: `https://cdn.databayt.org/hogwarts/video/intro/mirror/${a}/master.mp4` } }, [b]: { urls: { mp4: `https://cdn.databayt.org/hogwarts/video/intro/mirror/${b}/master.mp4` } } } }
  p.approvals.push({ gate: "script", version: "V001", by: "tester", at: "2026-12-21T09:00:00.000Z" })
  writeFileSync(file, JSON.stringify(p, null, 2))
  const shipped = row()
  assert.deepEqual(shipped.versions, [{ id: a, shipped: true, url: `https://cdn.databayt.org/hogwarts/video/intro/mirror/${a}/master.mp4` }, { id: b, shipped: false }])
  assert.equal(shipped.updatedAt, "2026-12-21T09:00:00.000Z")
  // a film with no markets is one version, named by its revision
  const plain = JSON.parse(sp("init", "--brand", "hogwarts", "--category", "intro", "--subject", "plain", "--lang", "ar").stdout).id
  assert.deepEqual(JSON.parse(sp("list", "--json").stdout).find((x) => x.id === plain).versions, [{ id: "V001", shipped: false }])
})

// ---- lock / plan / mirror ----------------------------------------------------------------------
const lockHome = join(root, "lock-projects")
const lockStub = join(root, "lock-stub")
const lenv = { ...env, PRODUCE_HOME: lockHome, PRODUCE_STUB_DIR: lockStub }
const lp = (...a) => spawnSync(process.execPath, [PRODUCE, ...a], { encoding: "utf8", env: lenv })
const lockUp = () => (existsSync(join(lockStub, "upload.log")) ? readFileSync(join(lockStub, "upload.log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [])
const newFilm = (subject) => JSON.parse(lp("init", "--brand", "hogwarts", "--category", "intro", "--subject", subject, "--lang", "ar").stdout).id
const lproject = (id) => JSON.parse(readFileSync(join(lockHome, id, "project.json"), "utf8"))
const ljson = (id, rel) => JSON.parse(readFileSync(join(lockHome, id, rel), "utf8"))
const KEYS = ["request", "research", "brief", "script", "storyboard", "assets", "visual", "audio", "edit", "render", "qa", "approval", "cdn", "publish"]

test("lock --all: 14 specs, plan, 14 locks with source default", () => {
  const id = newFilm("lockall")
  const r = lp("lock", id, "--all", "--json", "--no-sync")
  assert.equal(r.status, 0, r.stderr)
  const out = JSON.parse(r.stdout)
  assert.equal(out.plan.locked_all, true)
  assert.equal(out.locked.length, 14)
  const files = KEYS.map((k, i) => `00-plan/${String(i + 1).padStart(2, "0")}-${k}.spec`)
  for (const f of files) for (const ext of ["json", "md"]) assert.ok(existsSync(join(lockHome, id, `${f}.${ext}`)), `${f}.${ext}`)
  for (const f of ["plan.json", "plan.md"]) assert.ok(existsSync(join(lockHome, id, "00-plan", f)), f)
  const locks = lproject(id).locks
  assert.equal(Object.keys(locks).length, 14)
  for (const k of KEYS) assert.equal(locks[k].source, "default", k)
  assert.equal(locks.request.backfill, true) // request was done before it was locked
  const plan = ljson(id, "00-plan/plan.json")
  assert.equal(plan.steps.length, 14)
  assert.equal(plan.locked_all, true)
  const md = readFileSync(join(lockHome, id, "00-plan/07-visual.spec.md"), "utf8")
  assert.match(md, /^# 07 Visual — /)
  assert.match(md, /^- Look: /m)
  assert.ok(md.includes(`https://cdn.databayt.org/work/${id}/ref/06-production/visual-manifest.json`))
  assert.match(readFileSync(join(lockHome, id, "00-plan/plan.md"), "utf8"), /\| # \| Stage \| Tool \| Lane \| Output \| Gate \| Locked \|/)
  // repeating is a no-op for an unchanged spec
  const before = lproject(id).locks
  assert.deepEqual(JSON.parse(lp("lock", id, "--all", "--json", "--no-sync").stdout).locks, before)
})

test("lock --all --plan: picks, stage decisions, plan.input.json", () => {
  const id = newFilm("lockplan")
  const pf = join(root, "plan-in.json")
  writeFileSync(pf, JSON.stringify({ picks: { look: "3D" }, stages: { script: { decisions: { structure: "walkthrough" }, notes: "n" } }, cost: ["Veo: 4 clips"] }))
  const r = lp("lock", id, "--all", "--plan", pf, "--no-sync")
  assert.equal(r.status, 0, r.stderr)
  assert.equal(ljson(id, "00-plan/07-visual.spec.json").decisions.look, "3D")
  const sc = ljson(id, "00-plan/04-script.spec.json")
  assert.equal(sc.decisions.structure, "walkthrough")
  assert.equal(sc.source, "plan")
  assert.equal(sc.notes, "n")
  assert.ok(existsSync(join(lockHome, id, "00-plan/plan.input.json")))
  assert.deepEqual(ljson(id, "00-plan/plan.json").cost, ["Veo: 4 clips"])
  assert.match(readFileSync(join(lockHome, id, "00-plan/plan.md"), "utf8"), /Veo: 4 clips/)
})

test("lock <stage> --set / --spec", () => {
  const id = newFilm("lockset")
  assert.equal(lp("lock", id, "--all", "--no-sync").status, 0)
  const sha0 = lproject(id).locks.audio.sha
  const r = lp("lock", id, "audio", "--set", "voice=none", "--no-sync")
  assert.equal(r.status, 0, r.stderr)
  assert.equal(ljson(id, "00-plan/08-audio.spec.json").decisions.voice, "none")
  assert.notEqual(lproject(id).locks.audio.sha, sha0)
  assert.equal(lproject(id).locks.audio.source, "set")
  const bad = lp("lock", id, "audio", "--set", "look=3D", "--no-sync")
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /does not own/)
  const sf = join(root, "spec-in.json")
  writeFileSync(sf, JSON.stringify({ stage: "script", decisions: { structure: "x" } }))
  assert.notEqual(lp("lock", id, "visual", "--spec", sf, "--no-sync").status, 0)
  writeFileSync(sf, JSON.stringify({ stage: "visual", decisions: { look: "3D", extra: "kept" }, tool: "blender", notes: "hi" }))
  assert.equal(lp("lock", id, "visual", "--spec", sf, "--no-sync").status, 0)
  const sv = ljson(id, "00-plan/07-visual.spec.json")
  assert.equal(sv.source, "spec")
  assert.equal(sv.decisions.extra, "kept")
  assert.equal(lproject(id).locks.visual.source, "spec")
  writeFileSync(sf, JSON.stringify({ stage: "visual", tool: "no-such-tool" }))
  assert.notEqual(lp("lock", id, "visual", "--spec", sf, "--no-sync").status, 0)
})

test("lock --all keeps what a stage already decided; a plan's unknown tool falls back to the stage's own", () => {
  const id = newFilm("lockkeep")
  assert.equal(lp("lock", id, "--all", "--no-sync").status, 0)
  assert.equal(lp("lock", id, "audio", "--set", "voice=none", "--no-sync").status, 0)
  assert.equal(lp("lock", id, "--all", "--no-sync").status, 0)
  assert.equal(ljson(id, "00-plan/08-audio.spec.json").decisions.voice, "none")
  const pf = join(root, "plan-badtool.json")
  writeFileSync(pf, JSON.stringify({ stages: { visual: { tool: "Blender 5", decisions: { look: "3D" } } } }))
  const r = lp("lock", id, "--all", "--plan", pf, "--no-sync")
  assert.equal(r.status, 0)
  assert.match(r.stderr, /unknown tool/)
  const sv = ljson(id, "00-plan/07-visual.spec.json")
  assert.equal(sv.tool, "blender")
  assert.equal(sv.decisions.look, "3D")
  assert.equal(ljson(id, "00-plan/08-audio.spec.json").decisions.voice, "none")
})

test("a stage re-locked after it was done makes the later stages wait until it is redone", () => {
  const id = newFilm("lockstale")
  assert.equal(lp("lock", id, "--all", "--no-sync").status, 0)
  // request is done at init; changing its spec now marks the lock as changed
  assert.equal(lp("lock", id, "request", "--set", "ratio=16:9", "--no-sync").status, 0)
  assert.equal(lproject(id).locks.request.changed, true)
  const f = join(lockHome, id, "02-research/product-research.md")
  mkdirSync(dirname(f), { recursive: true })
  writeFileSync(f, "# research\n")
  const refused = lp("advance", id, "research", "--file", "02-research/product-research.md")
  assert.notEqual(refused.status, 0)
  assert.match(refused.stderr, /re-locked after it was done/)
  assert.equal(lp("advance", id, "request", "--file", "01-brief/request.json").status, 0)
  assert.equal(lproject(id).locks.request.changed, undefined)
  assert.equal(lp("advance", id, "research", "--file", "02-research/product-research.md").status, 0)
})

test("advance refuses a heavy stage with no lock, passes after lock, --force bypasses", () => {
  const id = newFilm("lockgate")
  const f = join(lockHome, id, "06-production/visual-manifest.json")
  writeFileSync(f, "{}")
  assert.equal(lp("approve", id, "--gate", "script", "--version", "V001", "--by", "tester", "--no-sync").status, 0)
  const r = lp("advance", id, "visual", "--file", f)
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /not locked.*produce lock/)
  assert.equal(lp("lock", id, "visual", "--no-sync").status, 0)
  assert.equal(lp("advance", id, "visual", "--file", f).status, 0)
  const f2 = join(lockHome, id, "07-audio/audio-package.json")
  writeFileSync(f2, "{}")
  assert.notEqual(lp("advance", id, "audio", "--file", f2).status, 0)
  assert.equal(lp("advance", id, "audio", "--file", f2, "--force").status, 0)
})

test("unlock drops the lock, keeps the specs, and the plan is no longer locked_all", () => {
  const id = newFilm("lockun")
  lp("lock", id, "--all", "--no-sync")
  const r = lp("unlock", id, "visual", "--json", "--no-sync")
  assert.equal(r.status, 0, r.stderr)
  assert.equal("visual" in lproject(id).locks, false)
  assert.ok(existsSync(join(lockHome, id, "00-plan/07-visual.spec.json")))
  assert.equal(ljson(id, "00-plan/plan.json").locked_all, false)
  assert.equal(JSON.parse(r.stdout).plan.locked_all, false)
  assert.equal(ljson(id, "00-plan/plan.json").steps.find((s) => s.stage === "visual").locked, false)
})

test("status --json: spec fields per stage, locks and plan", () => {
  const id = newFilm("lockstatus")
  assert.equal(JSON.parse(lp("status", id, "--json").stdout).plan, null)
  lp("lock", id, "--all", "--no-sync")
  const j = JSON.parse(lp("status", id, "--json").stdout)
  for (const s of j.stage_list) for (const k of ["dir", "spec", "spec_url", "file_url", "locked"]) assert.ok(k in s, `${s.key}.${k}`)
  const v = j.stage_list.find((s) => s.key === "visual")
  assert.equal(v.dir, "06-production")
  assert.equal(v.spec, join(lockHome, id, "00-plan/07-visual.spec.json"))
  assert.equal(v.spec_url, `https://cdn.databayt.org/work/${id}/ref/00-plan/07-visual.spec.json`)
  assert.equal(v.file_url, `https://cdn.databayt.org/work/${id}/ref/06-production/visual-manifest.json`)
  assert.equal(v.locked, true)
  assert.equal(j.stage_list.find((s) => s.key === "cdn").file_url, null)
  assert.equal(Object.keys(j.locks).length, 14)
  assert.equal(j.plan.locked_all, true)
  assert.equal(j.plan.url, `https://cdn.databayt.org/work/${id}/ref/00-plan/plan.md`)
})

test("url --path: the one mapping rule, and bad paths refused", () => {
  const id = newFilm("lockurl")
  const r = lp("url", id, "--path", "03-script/script.md")
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout.trim(), `https://cdn.databayt.org/work/${id}/ref/03-script/script.md`)
  for (const bad of ["../x", "/etc/passwd", "~/x", "a/../../b"]) assert.notEqual(lp("url", id, "--path", bad).status, 0, bad)
})

test("mirror: draft uploads nothing; --create uploads, writes index.json; fonts and 08-render skipped", () => {
  const id = newFilm("lockmirror")
  const d = join(lockHome, id)
  writeFileSync(join(d, "03-script/script.md"), "# s")
  writeFileSync(join(d, "03-script/brand.ttf"), "font")
  writeFileSync(join(d, "08-render/masters/master.mp4"), "mp4")
  const before = lockUp().length
  const draft = lp("mirror", id, "--stage", "script")
  assert.equal(draft.status, 0, draft.stderr)
  assert.match(draft.stdout, /DRAFT/)
  assert.ok(draft.stdout.includes(`https://cdn.databayt.org/work/${id}/ref/03-script/script.md`))
  assert.match(draft.stdout, /brand\.ttf — fonts/)
  assert.equal(lockUp().length, before)
  assert.equal(existsSync(join(d, "03-script/index.json")), false)
  const all = lp("mirror", id)
  assert.match(all.stdout, /08-render\/masters\/master\.mp4 — masters/)
  const r = lp("mirror", id, "--stage", "script", "--create")
  assert.equal(r.status, 0, r.stderr)
  const ups = lockUp().slice(before)
  assert.deepEqual(ups.map((u) => u.key).sort(), [`work/${id}/ref/03-script/index.json`, `work/${id}/ref/03-script/script.md`])
  const idx = ljson(id, "03-script/index.json")
  assert.equal(idx.film, id)
  assert.equal(idx.stage, "script")
  assert.deepEqual(idx.files.map((f) => f.path), ["03-script/script.md"])
  assert.equal(idx.files[0].bytes, 3)
  assert.equal(ups.some((u) => /brand\.ttf|08-render/.test(u.key)), false)
})

test("issue draft with locks: still 14 stage lines, a Plan section, the kun comment last", () => {
  const id = newFilm("lockissue")
  let r = lp("issue", id)
  assert.equal((r.stdout.match(/^- \[[ x]\] \d\d /gm) ?? []).length, 14)
  assert.ok(r.stdout.includes("## Plan"))
  assert.ok(r.stdout.includes("locked: 0 of 14"))
  assert.match(r.stdout, /^- \[ \] 07 visual → `06-production\/visual-manifest\.json` · open$/m)
  lp("lock", id, "--all", "--no-sync")
  r = lp("issue", id)
  assert.equal((r.stdout.match(/^- \[[ x]\] \d\d /gm) ?? []).length, 14)
  assert.ok(r.stdout.includes("locked: 14 of 14"))
  assert.match(r.stdout, /^- \[ \] 07 visual → .* · locked by tester$/m)
  assert.ok(r.stdout.indexOf("## Plan") < r.stdout.indexOf("## Work orders"))
  assert.equal(r.stdout.trim().split("\n").at(-1), `<!-- kun: repos=kun; items=skill:produce; film=${id} -->`)
})

test("types: alias, default subject, slug <type>/<subject>, refusals, predicted URL, the types listing", () => {
  const home = join(root, "types-projects")
  const e = { ...env, PRODUCE_HOME: home }
  const sp = (...a) => spawnSync(process.execPath, [PRODUCE, ...a], { encoding: "utf8", env: e })
  const a = JSON.parse(sp("init", "--brand", "hogwarts", "--category", "intro", "--subject", "owners", "--lang", "ar").stdout)
  assert.equal(a.id, "hogwarts-introduction-owners-v001")
  assert.equal(a.slug, "introduction/owners")
  assert.equal(JSON.parse(readFileSync(join(home, a.id, "project.json"), "utf8")).category, "introduction")
  // the subject defaults to the type's default
  assert.equal(JSON.parse(sp("init", "--brand", "hogwarts", "--category", "spotlight", "--lang", "ar").stdout).slug, "spotlight/main")
  // a type the brand does not have is refused and the brand's types are listed
  const bad = sp("init", "--brand", "hogwarts", "--category", "listing", "--subject", "x")
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /introduction, spotlight, tutorial, support, course/)
  assert.notEqual(sp("init", "--brand", "mkan", "--category", "product", "--subject", "x").status, 0)
  // a slug has at most one slash
  assert.notEqual(sp("init", "--brand", "hogwarts", "--category", "spotlight", "--subject", "x", "--slug", "a/b/c").status, 0)
  // the predicted URL follows the rule
  const f = JSON.parse(sp("init", "--brand", "hogwarts", "--category", "spotlight", "--subject", "attendance", "--lang", "ar", "--markets", "sd").stdout).id
  assert.equal(f, "hogwarts-spotlight-attendance-v001")
  assert.match(sp("url", f).stdout, /https:\/\/cdn\.databayt\.org\/hogwarts\/video\/spotlight\/attendance\/sd-ar\/fb-9x16\.mp4/)
  assert.match(sp("url", f).stdout, /manifest https:\/\/cdn\.databayt\.org\/hogwarts\/video\/spotlight\/attendance\/manifest\.json/)
  // set slug accepts the slash form, and a ship dry-run needs only the approval (the slug path is not the blocker)
  assert.equal(sp("set", f, "slug", "spotlight/attendance-2").status, 0)
  assert.match(sp("url", f).stdout, /spotlight\/attendance-2\/sd-ar/)
  // the listing
  const t = JSON.parse(sp("types", "--brand", "mkan", "--json").stdout)
  assert.equal(t.id, "mkan-<type>-<subject>-v<NNN>")
  assert.ok(t.types.some((x) => x.id === "listing"))
  assert.ok(!t.types.some((x) => x.id === "spotlight"))
  assert.match(sp("types", "--brand", "hogwarts").stdout, /spotlight +Spotlight +0:30 9:16 Facebook/)
})

// ---- identity path, storyboard gate, capture check, stalled, friction ---------------------------------
import { cpSync, symlinkSync } from "node:fs"
import { createHash } from "node:crypto"
const gHome = mkdtempSync(join(tmpdir(), "produce-gates-"))
const gMedia = join(gHome, "media")
const gEnv = { ...process.env, PRODUCE_HOME: join(gHome, "projects"), PRODUCE_STUB_DIR: join(gHome, "stub"), PRODUCE_MEDIA: gMedia, KUN_LOGIN: "tester" }
const gp = (...a) => spawnSync("node", [PRODUCE, ...a], { encoding: "utf8", env: gEnv })
const gNew = (subject) => JSON.parse(gp("init", "--brand", "hogwarts", "--category", "intro", "--subject", subject, "--lang", "ar").stdout).id
const gDir = (id) => join(gHome, "projects", id)

test("identity and markets resolve through KUN_DIR when the HERE-relative content path is absent (installed copy)", () => {
  // an installed copy: <root>/.claude/skills/produce is a real copy, <root>/.claude/skills/edit is the shared dep,
  // and <root>/content does not exist, so the old HERE/../../../../content path points at nothing
  const root2 = join(gHome, "installed")
  mkdirSync(join(root2, ".claude", "skills"), { recursive: true })
  cpSync(join(dirname(PRODUCE), ".."), join(root2, ".claude", "skills", "produce"), { recursive: true })
  symlinkSync(join(dirname(PRODUCE), "..", "..", "edit"), join(root2, ".claude", "skills", "edit"))
  assert.ok(!existsSync(join(root2, "content")))
  const kunDir = join(dirname(PRODUCE), "..", "..", "..", "..")
  const r = spawnSync("node", [join(root2, ".claude/skills/produce/scripts/produce.mjs"), "init", "--brand", "hogwarts", "--category", "intro", "--subject", "installed", "--identity", "hogwarts", "--markets", "sd", "--lang", "ar"], { encoding: "utf8", env: { ...gEnv, KUN_DIR: kunDir } })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(r.stdout).identity, "hogwarts")
  assert.deepEqual(JSON.parse(r.stdout).markets, ["sd"])
})

test("advance storyboard refuses until the script gate is approved; --force skips; approval opens it", () => {
  const id = gNew("sbgate")
  const sl = join(gDir(id), "04-storyboard/shot-list.json")
  const one = { id, scenes: [{ id: "s1", durationS: 3, narration: { ar: "x" }, visual: "v", camera: "static", source: { type: "capture", ref: "a/b/c.png" }, transition: "cut", sound: "none" }] }
  writeFileSync(sl, JSON.stringify(one))
  const r = gp("advance", id, "storyboard", "--file", sl)
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /"storyboard" needs the signed script.*produce approve .* --gate script/)
  assert.equal(gp("advance", id, "storyboard", "--file", sl, "--force").status, 0)
  const id2 = gNew("sbgate2")
  assert.equal(gp("approve", id2, "--gate", "script", "--version", "V001", "--by", "tester").status, 0)
  writeFileSync(join(gDir(id2), "04-storyboard/shot-list.json"), JSON.stringify({ ...one, id: id2 }))
  assert.equal(gp("advance", id2, "storyboard", "--file", join(gDir(id2), "04-storyboard/shot-list.json")).status, 0)
})

test("advance script fails with the list of missing CAPTURE paths; --force and existing files pass; banned names are ignored", () => {
  const id = gNew("capcheck")
  const script = join(gDir(id), "03-script/script.md")
  mkdirSync(join(gMedia, "hogwarts/add-student/iphone-16"), { recursive: true })
  writeFileSync(join(gMedia, "hogwarts/add-student/iphone-16/06-personal-filled-ar.png"), "x")
  writeFileSync(join(gMedia, "hogwarts/add-student/iphone-16/07-father-ar.png"), "x")
  writeFileSync(script, [
    "- **CAPTURE** = real capture. Base path: `~/media/hogwarts/<flow>/iphone-16/`.",
    "| 6 | **CAPTURE** `add-student/iphone-16/05-personal-filled-ar.png` → `07-father-ar.png` → `09-academic-ar.png`. | x |",
    "| 4 | **CAPTURE** `feature-dashboard/iphone-16/01-top-ar.png`. Do **not** use `02-middle-ar.png`. | x |",
    "| 7 | **ILLUSTRATIVE** `not-a-capture/x/y.png` | x |",
  ].join("\n"))
  const r = gp("advance", id, "script", "--file", script)
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /3 captures missing/)
  for (const m of ["add-student/iphone-16/05-personal-filled-ar.png", "add-student/iphone-16/09-academic-ar.png", "feature-dashboard/iphone-16/01-top-ar.png"]) assert.ok(r.stderr.includes(m), m)
  for (const m of ["07-father", "02-middle", "not-a-capture"]) assert.ok(!r.stderr.includes(m), `${m} must not be reported`)
  assert.equal(gp("advance", id, "script", "--file", script, "--force").status, 0)
  // every path exists: passes without --force
  const id2 = gNew("capok")
  const s2 = join(gDir(id2), "03-script/script.md")
  writeFileSync(s2, "| 6 | **CAPTURE** `add-student/iphone-16/06-personal-filled-ar.png` → `07-father-ar.png` | x |")
  assert.equal(gp("advance", id2, "script", "--file", s2).status, 0)
})

test("stalled --json lists a gate waiting longer than the threshold, with the stage record's time", () => {
  const id = gNew("stall")
  const s = join(gDir(id), "03-script/script.md")
  writeFileSync(s, "# script")
  assert.equal(gp("advance", id, "script", "--file", s).status, 0)
  assert.equal(JSON.parse(gp("stalled", "--json").stdout).filter((x) => x.id === id).length, 0, "just recorded: not stalled")
  const pj = join(gDir(id), "project.json")
  const p = JSON.parse(readFileSync(pj, "utf8"))
  p.stages.script.at = new Date(Date.now() - 9 * 24 * 3600 * 1000).toISOString()
  writeFileSync(pj, JSON.stringify(p))
  const list = JSON.parse(gp("stalled", "--json").stdout)
  const row = list.find((x) => x.id === id)
  assert.equal(row.gate, "script")
  assert.equal(row.days, 9)
  assert.equal(row.since, p.stages.script.at)
  assert.match(gp("stalled").stdout, new RegExp(`${id}  script gate waiting 9d`))
  assert.equal(JSON.parse(gp("stalled", "--hours", "400", "--json").stdout).filter((x) => x.id === id).length, 0)
  // signing the gate clears it
  assert.equal(gp("approve", id, "--gate", "script", "--version", "V001", "--by", "tester").status, 0)
  assert.equal(JSON.parse(gp("stalled", "--json").stdout).filter((x) => x.id === id).length, 0)
})

test("friction: a draft grouped by project and date, never created without --create, and filed items are remembered", () => {
  const id = gNew("fric")
  mkdirSync(join(gDir(id), "09-quality"), { recursive: true })
  writeFileSync(join(gDir(id), "09-quality/friction.md"), "## 2026-11-22 — init\n- the first thing broke\n- the second thing broke\n\n## 2026-11-23 — script\n- a third thing\n")
  const r = gp("friction")
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^title: video: friction from productions \(\d+ items\)\nlabels: dept:video, P2\n/)
  assert.ok(r.stdout.includes(`### ${id}`))
  assert.ok(r.stdout.includes("**2026-11-22 — init**\n- the first thing broke\n- the second thing broke"))
  assert.ok(r.stdout.includes("**2026-11-23 — script**\n- a third thing"))
  assert.ok(!existsSync(join(gHome, "stub/gh.log")), "a draft calls no gh")
  assert.ok(!existsSync(join(gHome, "projects/_index/friction-filed.json")), "a draft records nothing")
  // seed the filed state as --create would, then only new bullets are drafted (no gh call in this test)
  const h = (t) => createHash("sha256").update(`${id}\n${t}`).digest("hex").slice(0, 12)
  mkdirSync(join(gHome, "projects/_index"), { recursive: true })
  writeFileSync(join(gHome, "projects/_index/friction-filed.json"), JSON.stringify({ filed: { [h("the first thing broke")]: { issue: "x", at: "now" } } }))
  const r2 = gp("friction")
  assert.ok(!r2.stdout.includes("the first thing broke"))
  assert.ok(r2.stdout.includes("the second thing broke"))
})

// ---- doc: a stage's Markdown as a ready Claude Docs payload ---------------------------------------
const docJson = (id, ...a) => { const r = gp("doc", id, ...a, "--json"); return { r, o: r.status === 0 ? JSON.parse(r.stdout) : null } }
const putScript = (id, md, file = "03-script/script.md") => { mkdirSync(dirname(join(gDir(id), file)), { recursive: true }); writeFileSync(join(gDir(id), file), md) }

test("doc: title, exact byline, lead, s1..s3 tokens, matching pending blocks, fills in order, Arabic byte-exact", () => {
  const id = gNew("docok")
  const table = "| المشهد | الوصف |\n| --- | --- |\n| ١ | مدرسة هوغورتس |"
  putScript(id, `---\nstatus: draft\n---\n# السيناريو\n\nمقدمة قصيرة.\n<!-- hidden note -->\n\n## الافتتاح\n\nنص الافتتاح.\n\n## المشاهد\n\n${table}\n\n## الخاتمة\n\n- نقطة\n`)
  const { r, o } = docJson(id, "script")
  assert.equal(r.status, 0, r.stderr)
  const md = o.birth.container.create.doc.markdown, blocks = o.birth.container.create.doc.blocks
  assert.deepEqual(o.birth.batch, [])
  assert.equal(o.birth.container.kind, "project")
  assert.equal(o.birth.container.create.name, "السيناريو")
  assert.ok(md.startsWith("# السيناريو\n\n<?claude block asof?> · <?claude block me?>\n\nمقدمة قصيرة.\n\n<?claude block s1?>"))
  assert.ok(!md.includes("hidden note") && !md.includes("status: draft"))
  assert.ok(md.includes("<?claude block s2?>") && md.trim().endsWith("<?claude block s3?>"))
  assert.ok(!/^## /m.test(md), "no ## lines in the birth")
  assert.match(blocks.asof.value, /^\d{4}-\d\d-\d\d$/)
  assert.deepEqual(blocks.me, { type: "mention", user: "me" })
  assert.deepEqual(blocks.s1, { type: "pending", intent: "الافتتاح: from 03-script/script.md" })
  assert.deepEqual(o.fills.map((f) => f.key), ["s1", "s2", "s3"])
  assert.deepEqual(o.fills.map((f) => f.heading), ["الافتتاح", "المشاهد", "الخاتمة"])
  assert.ok(o.fills.every((f) => f.markdown.startsWith(`## ${f.heading}\n\n`)))
  assert.ok(o.fills[1].markdown.includes(table))
  assert.deepEqual(o.warnings, [])
  assert.equal(o.existing, null)
  assert.equal(o.record, `node ~/.claude/skills/produce/scripts/produce.mjs set ${id} doc script <url>`)
})

test("doc: a malformed table row warns and names the section; the table is not rewritten", () => {
  const id = gNew("docbad")
  putScript(id, "# T\n\n## Shots\n\n| a | b |\n| - | - |\n| 1 | 2 | 3 |\n")
  const { o } = docJson(id, "script")
  assert.equal(o.warnings.length, 1)
  assert.match(o.warnings[0], /^Shots: table row 3 .* has 3 cells, header has 2/)
  assert.ok(o.fills[0].markdown.includes("| 1 | 2 | 3 |"))
  putScript(id, "# T\n\n## Nosep\n\n| a | b |\n| 1 | 2 |\n")
  assert.match(docJson(id, "script").o.warnings[0], /^Nosep: .*no separator row/)
})

test("doc: a literal <?claude in the source is escaped", () => {
  const id = gNew("docesc")
  putScript(id, "# T\n\nlead <?claude block evil?>\n\n## A\n\nbody <?claude block me?> end\n")
  const { o } = docJson(id, "script")
  const all = JSON.stringify(o)
  assert.equal((o.birth.container.create.doc.markdown.match(/<\?claude/g) ?? []).length, 3, "only byline x2 + s1")
  assert.ok(!o.fills[0].markdown.includes("<?claude"))
  assert.ok(all.includes("&lt;?claude block evil?>"))
})

test("doc: no ## sections gives one pending s1 named after the kind", () => {
  const id = gNew("docflat")
  putScript(id, "# Flat\n\nsome text\n\nmore text\n", "00-plan/plan.md")
  const { o } = docJson(id, "plan")
  assert.deepEqual(o.fills, [{ key: "s1", heading: "Plan", markdown: "## Plan\n\nsome text\n\nmore text" }])
  assert.deepEqual(o.birth.container.create.doc.blocks.s1, { type: "pending", intent: "Plan: from 00-plan/plan.md" })
  assert.ok(!o.birth.container.create.doc.markdown.includes("some text"))
})

test("doc: a missing default file exits non-zero naming the path; --file overrides", () => {
  const id = gNew("docmiss")
  const r = gp("doc", id, "look")
  assert.notEqual(r.status, 0)
  assert.ok(r.stderr.includes(join(gDir(id), "06-production/look.md")), r.stderr)
  putScript(id, "# Other\n\n## X\n\nbody\n", "notes/other.md")
  assert.equal(docJson(id, "look", "--file", "notes/other.md").o.birth.container.create.name, "Other")
})

test("doc: an existing docs[kind] is reported, and the payload is still printed; nothing is written", () => {
  const id = gNew("docexist")
  putScript(id, "# T\n\n## A\n\nbody\n")
  assert.equal(gp("set", id, "doc", "script", "https://claude.ai/artifact/abc").status, 0)
  const before = readFileSync(join(gDir(id), "project.json"), "utf8")
  const { o } = docJson(id, "script")
  assert.equal(o.existing.url, "https://claude.ai/artifact/abc")
  assert.equal(o.fills.length, 1)
  const h = gp("doc", id, "script")
  assert.match(h.stdout, /already exists: https:\/\/claude\.ai\/artifact\/abc/)
  assert.equal(readFileSync(join(gDir(id), "project.json"), "utf8"), before)
})

test("doc: a table in the lead opens the first section (Shot list for storyboard); the lead stays the short paragraph", () => {
  const id = gNew("doclead1")
  putScript(id, "# SB\n\nشرح قصير.\n\n| id | time |\n|---|---|\n| s01 | 0-6 |\n\n## Open decisions\n\nq\n", "04-storyboard/storyboard.md")
  const { o } = docJson(id, "storyboard")
  const md = o.birth.container.create.doc.markdown
  assert.ok(md.includes("شرح قصير.\n\n<?claude block s1?>\n\n<?claude block s2?>"))
  assert.ok(!md.includes("| s01 |"))
  assert.deepEqual(o.fills.map((f) => [f.key, f.heading]), [["s1", "Shot list"], ["s2", "Open decisions"]])
  assert.ok(o.fills[0].markdown.startsWith("## Shot list\n\n| id | time |"))
  assert.deepEqual(o.warnings, [])
})

test("doc: a list or fenced block in the lead also splits it (script -> Script)", () => {
  const id = gNew("doclead2")
  putScript(id, "# S\n\nintro\n\n- one\n- two\n\n## B\n\nb\n")
  const { o } = docJson(id, "script")
  assert.deepEqual(o.fills.map((f) => f.heading), ["Script", "B"])
  assert.ok(o.fills[0].markdown.includes("- one\n- two"))
  putScript(id, "# S\n\nintro\n\n```text\nx\n```\n\n## B\n\nb\n")
  assert.deepEqual(docJson(id, "script").o.fills.map((f) => f.heading), ["Script", "B"])
})

test("doc: a lead over ~600 chars keeps only its first paragraph; the rest opens a new first section", () => {
  const id = gNew("doclead3")
  const long = "كلمة ".repeat(150).trim()
  putScript(id, `# P\n\nfirst para\n\n${long}\n\nthird para\n\n## B\n\nb\n`, "00-plan/plan.md")
  const { o } = docJson(id, "plan")
  const md = o.birth.container.create.doc.markdown
  assert.ok(md.includes("first para\n\n<?claude block s1?>") && !md.includes("third para"))
  assert.deepEqual(o.fills.map((f) => [f.key, f.heading]), [["s1", "Plan"], ["s2", "B"]])
  assert.ok(o.fills[0].markdown.startsWith(`## Plan\n\n${long}\n\nthird para`))
  // a short lead without a block is untouched
  putScript(id, "# P\n\na\n\nb\n\n## B\n\nb\n", "00-plan/plan.md")
  const o2 = docJson(id, "plan").o
  assert.deepEqual(o2.fills.map((f) => f.heading), ["B"])
  assert.ok(o2.birth.container.create.doc.markdown.includes("a\n\nb\n\n<?claude block s1?>"))
})

// ---- lanes: init --category carries the type's defaults and recipe.skip into the project ----------------
test("init --category: a lane's defaults feed lock --all and its recipe.skip stages are skipped (done for next, status and the issue)", () => {
  const repoRoot = join(dirname(PRODUCE), "..", "..", "..", "..")
  const kunDir = join(gHome, "kun-lane")
  mkdirSync(join(kunDir, "departments"), { recursive: true })
  symlinkSync(join(repoRoot, ".claude"), join(kunDir, ".claude"))
  symlinkSync(join(repoRoot, "content"), join(kunDir, "content"))
  cpSync(join(repoRoot, "departments", "video"), join(kunDir, "departments", "video"), { recursive: true })
  const tf = join(kunDir, "departments", "video", "types.json")
  const types = JSON.parse(readFileSync(tf, "utf8"))
  types.types.spotlight.defaults = { length: "0:30", ratio: "1:1", platform: "Instagram" }
  types.types.spotlight.recipe = { skip: ["research", "visual"], tools: ["filmcraft"], effort: "low" }
  writeFileSync(tf, JSON.stringify(types))
  const lenv = { ...gEnv, KUN_DIR: kunDir, PRODUCE_STUB_DIR: join(gHome, "stub-lane") }
  mkdirSync(lenv.PRODUCE_STUB_DIR, { recursive: true })
  const lp2 = (...a) => spawnSync("node", [PRODUCE, ...a], { encoding: "utf8", env: lenv })
  const r = lp2("init", "--brand", "hogwarts", "--category", "spotlight", "--subject", "lane", "--lang", "ar")
  assert.equal(r.status, 0, r.stderr)
  const id = JSON.parse(r.stdout).id
  const p = JSON.parse(readFileSync(join(gHome, "projects", id, "project.json"), "utf8"))
  assert.deepEqual(p.laneDefaults, { length: "0:30", ratio: "1:1", platform: "Instagram" })
  assert.deepEqual(p.laneSkip, ["research", "visual"])
  assert.equal(p.stages.research.status, "skipped")
  assert.equal(p.stages.visual.status, "skipped")
  assert.equal(p.stages.script, undefined)
  // next steps over request (done) and research (skipped): brief
  const list = JSON.parse(lp2("list", "--json", "--repo", "hogwarts").stdout).find((x) => x.id === id)
  assert.equal(list.next, "brief")
  const st = JSON.parse(lp2("status", id, "--json").stdout)
  assert.equal(st.stage_list.find((s) => s.key === "research").status, "skipped")
  assert.equal(st.stage_list.find((s) => s.key === "research").done, true)
  assert.equal(st.next, "brief")
  assert.equal(st.stage_list.find((s) => s.key === "script").done, false)
  // no gate waits on a stage that never ran
  assert.ok(!st.gates.look)
  assert.match(lp2("status", id).stdout, /\[-\] 02 research/)
  assert.match(lp2("issue", id).stdout, /- \[x\] 02 research .*· skipped/)
  // lock --all: the lane's defaults are the decisions (a plan's own pick still wins)
  assert.equal(lp2("lock", id, "--all", "--no-sync", "--json").status, 0)
  const spec = (n, k) => JSON.parse(readFileSync(join(gHome, "projects", id, "00-plan", `${n}-${k}.spec.json`), "utf8"))
  assert.equal(spec("01", "request").decisions.length, "0:30")
  assert.equal(spec("01", "request").decisions.ratio, "1:1")
  assert.equal(spec("01", "request").decisions.platform, "Instagram")
  const planFile = join(gHome, "plan-lane.json")
  writeFileSync(planFile, JSON.stringify({ picks: { length: "2:00" } }))
  assert.equal(lp2("lock", id, "--all", "--no-sync", "--plan", planFile).status, 0)
  assert.equal(spec("01", "request").decisions.length, "2:00")
  assert.equal(spec("01", "request").decisions.ratio, "1:1")
  // a type without defaults or a recipe leaves both out
  const plain = JSON.parse(lp2("init", "--brand", "hogwarts", "--category", "tutorial", "--subject", "plain", "--lang", "ar").stdout).id
  const pp = JSON.parse(readFileSync(join(gHome, "projects", plain, "project.json"), "utf8"))
  assert.equal(pp.laneSkip, undefined)
  assert.equal(pp.stages.research, undefined)
})

// ---- frictions from productions (#453): type defaults, format, dialect, voice lines, caption gate, readiness fixes ----
const tut = run("init", "--brand", "hogwarts", "--category", "tutorial", "--subject", "friction", "--markets", "sd", "--lang", "ar")
assert.equal(tut.status, 0, tut.stderr)
const TID = JSON.parse(tut.stdout).id
const tutJson = () => JSON.parse(run("status", TID, "--json").stdout)
const specOf = (id, file) => JSON.parse(readFileSync(join(HOME, id, "00-plan", file), "utf8"))

test("type defaults: a tutorial film defaults structure to walkthrough, not problem-proof-cta (also for an old film with no laneDefaults)", () => {
  assert.equal(project(TID).laneDefaults.structure, "walkthrough")
  assert.equal(run("lock", TID, "script").status, 0)
  assert.equal(specOf(TID, "04-script.spec.json").decisions.structure, "walkthrough")
  // a film made before the type carried defaults: project.json has no laneDefaults at all
  const old = JSON.parse(run("init", "--brand", "hogwarts", "--category", "tutorial", "--subject", "old").stdout).id
  const pj = join(HOME, old, "project.json")
  const p = project(old); delete p.laneDefaults
  writeFileSync(pj, JSON.stringify(p))
  assert.equal(run("lock", old, "script", "--no-sync").status, 0)
  assert.equal(specOf(old, "04-script.spec.json").decisions.structure, "walkthrough")
})

test("format: the film's own ratio and platform beat the lane's 16:9 YouTube; status --json shows them", () => {
  let j = tutJson()
  assert.equal(j.format.ratio, "16:9")
  assert.equal(j.format.source.ratio, "lane")
  assert.equal(run("set", TID, "ratio", "7:5").status, 2) // not a settings option
  assert.equal(run("set", TID, "ratio", "9:16").status, 0)
  assert.equal(run("set", TID, "platform", "Facebook").status, 0)
  j = tutJson()
  assert.deepEqual([j.format.ratio, j.format.platform, j.format.source.ratio], ["9:16", "Facebook", "request"])
  assert.equal(JSON.parse(readFileSync(join(HOME, TID, "01-brief/request.json"), "utf8")).ratio, "9:16")
  assert.equal(run("lock", TID, "request", "--no-sync").status, 0)
  const d = specOf(TID, "01-request.spec.json").decisions
  assert.deepEqual([d.ratio, d.platform], ["9:16", "Facebook"])
})

test("init --ratio --platform --dialect set the film's own choices from the start", () => {
  const r = run("init", "--brand", "hogwarts", "--category", "tutorial", "--subject", "wa", "--ratio", "9:16", "--platform", "Facebook", "--dialect", "sudanese")
  assert.equal(r.status, 0, r.stderr)
  const id = JSON.parse(r.stdout).id
  const j = JSON.parse(run("status", id, "--json").stdout)
  assert.deepEqual([j.format.ratio, j.format.platform, j.dialect], ["9:16", "Facebook", "sudanese"])
})

test("dialect: the film's dialect beats markets.json (sd is msa); the market shows through when none is set", () => {
  let j = tutJson()
  assert.equal(j.dialect, null)
  assert.equal(j.variants[0].dialect, "msa")
  assert.equal(run("set", TID, "dialect", "sudanese").status, 0)
  assert.equal(project(TID).dialect, "sudanese")
  j = tutJson()
  assert.equal(j.variants[0].dialect, "sudanese")
  assert.equal(run("set", TID, "dialect", "Not Valid").status, 2)
})

test("voice.mjs has a sudanese preset worded like the others", () => {
  const src = readFileSync(join(dirname(PRODUCE), "..", "..", "edit", "scripts", "media", "voice.mjs"), "utf8")
  assert.match(src, /sudanese: "Speak in a calm, plain Sudanese Arabic dialect/)
})

const SCRIPT = ["# s", "", "| Who | Role |", "| --- | --- |", "| N | voice |", "", "| # / beat | Time | On screen (AR) | Voice (AR, Sudanese) |", "|---|---|---|---|", "| 0 Open | 0–8 | card | أهلاً بيك. |", "| 1 Next | 8–15 | | الخطوة التانية \\| بسيطة. |", "| 2 Silent | 15–18 | x | |", ""].join("\n")
test("lines: the Voice column in order, read-only by default, --out writes the voice script shape", () => {
  const f = join(HOME, TID, "03-script/script.md")
  writeFileSync(f, SCRIPT)
  const before = readFileSync(f, "utf8")
  const r = run("lines", TID, "--json")
  assert.equal(r.status, 0, r.stderr)
  const j = JSON.parse(r.stdout)
  assert.deepEqual(j.lines, ["أهلاً بيك.", "الخطوة التانية | بسيطة."])
  assert.equal(j.lang, "ar")
  assert.equal(j.dialect, "sudanese")
  assert.equal(j.out, null)
  assert.equal(readFileSync(f, "utf8"), before)
  const out = join(root, "voice-lines.json")
  assert.equal(run("lines", TID, "--out", out).status, 0)
  const o = JSON.parse(readFileSync(out, "utf8"))
  assert.deepEqual(Object.keys(o), ["lang", "dialect", "lines"])
  assert.equal(o.lines.length, 2)
})

test("lines refuses clearly: no beats table, no Voice column, no script", () => {
  const f = join(HOME, TID, "03-script/script.md")
  writeFileSync(f, "# s\n\njust prose\n")
  let r = run("lines", TID)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /no beats table/)
  writeFileSync(f, "| a | b |\n|---|---|\n| 1 | 2 |\n")
  r = run("lines", TID)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /no Voice column/)
  writeFileSync(f, "| Beat | Voice id | x |\n|---|---|---|\n| 1 | v1 | 2 |\n")
  assert.match(run("lines", TID).stderr, /no Voice column/)
  rmSync(f)
  assert.match(run("lines", TID).stderr, /no script yet/)
})

test("lines: two Voice columns need the variant's language to pick one", () => {
  const r = run("init", "--brand", "hogwarts", "--category", "intro", "--subject", "two", "--markets", "sa", "--lang", "ar,en")
  const id = JSON.parse(r.stdout).id
  writeFileSync(join(HOME, id, "03-script/script.md"), "| # | Voice — AR | Voice — EN |\n|---|---|---|\n| 1 | مرحبا | hello |\n")
  assert.match(run("lines", id).stderr, /--variant/)
  const j = JSON.parse(run("lines", id, "--variant", "sa-en", "--json").stdout)
  assert.deepEqual(j.lines, ["hello"])
  assert.deepEqual(JSON.parse(run("lines", id, "--variant", "sa-ar", "--json").stdout).lines, ["مرحبا"])
})

test("advance publish refuses an empty or TODO caption, and says what to fill", () => {
  const mf = join(HOME, TID, "10-publishing/metadata.json")
  const pub = join(HOME, TID, "10-publishing/publishing-record.md")
  writeFileSync(pub, "published")
  let r = run("advance", TID, "publish", "--variant", "sd-ar", "--file", pub)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /real caption.*10-publishing\/metadata\.json.*"TODO"/)
  const m = JSON.parse(readFileSync(mf, "utf8"))
  writeFileSync(mf, JSON.stringify({ ...m, caption: "  " }))
  assert.match(run("advance", TID, "publish", "--variant", "sd-ar", "--file", pub).stderr, /empty/)
  // a real caption gets past this gate (the next gate, the publish approval, speaks instead)
  writeFileSync(mf, JSON.stringify({ ...m, caption: "الرسوم من موبايلك" }))
  r = run("advance", TID, "publish", "--variant", "sd-ar", "--file", pub)
  assert.doesNotMatch(r.stderr, /caption/)
  assert.match(r.stderr, /own approval/)
})

test("readiness: every row that is not ok carries a fix, the original keys stay", () => {
  const r = spawnSync(process.execPath, [PRODUCE, "readiness", "--json"], { encoding: "utf8", env: { ...env, PATH: "/usr/bin:/bin", HOME: root } })
  const j = JSON.parse(r.stdout)
  assert.ok(Array.isArray(j.rows) && "ok" in j)
  for (const x of j.rows) {
    for (const k of ["name", "level", "critical", "detail"]) assert.ok(k in x, k)
    if (x.level !== "ok") assert.ok(x.fix, `${x.name} has no fix`)
  }
})

// ---- ship: immutable revisions, verify, the catalogue, the web rendition, UTM (databayt/kun#455) ------------------
const hasFF = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0
const sHome = mkdtempSync(join(tmpdir(), "produce-ship-"))
function shipFilm(name, { subject = name } = {}) {
  const home = join(sHome, name, "projects"), stub = join(sHome, name, "stub")
  mkdirSync(stub, { recursive: true })
  const e = { ...process.env, PRODUCE_HOME: home, PRODUCE_STUB_DIR: stub, PRODUCE_MEDIA: join(sHome, "media"), KUN_LOGIN: "tester" }
  const sp = (...a) => spawnSync(process.execPath, [PRODUCE, ...a], { encoding: "utf8", env: e })
  const id = JSON.parse(sp("init", "--brand", "hogwarts", "--category", "spotlight", "--subject", subject, "--lang", "ar", "--markets", "sd").stdout).id
  const d = join(home, id, "08-render/sd-ar")
  mkdirSync(d, { recursive: true })
  const master = join(d, "fb-9x16.mp4")
  if (hasFF) spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=1080x1920:rate=10:duration=2", "-f", "lavfi", "-i", "sine=duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", master])
  else writeFileSync(master, "not a video")
  writeFileSync(join(d, "poster.webp"), "poster-bytes")
  writeFileSync(join(d, "ar.vtt"), "WEBVTT\n\n00:00.000 --> 00:01.000\nمرحبا\n")
  const qa = join(home, id, "09-quality/qa.md")
  writeFileSync(qa, "ok")
  const ar = sp("advance", id, "render", "--variant", "sd-ar", "--file", master, "--force"); assert.equal(ar.status, 0, ar.stderr)
  const aq = sp("advance", id, "qa", "--variant", "sd-ar", "--file", qa, "--verdict", "pass", "--force"); assert.equal(aq.status, 0, aq.stderr)
  const apv = sp("approve", id, "--version", "V001", "--by", "tester", "--variant", "sd-ar"); assert.equal(apv.status, 0, apv.stderr)
  const up = () => (existsSync(join(stub, "upload.log")) ? readFileSync(join(stub, "upload.log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [])
  const pj = () => JSON.parse(readFileSync(join(home, id, "project.json"), "utf8"))
  return { home, stub, e, sp, id, d, master, up, pj }
}
const KEYBASE = "hogwarts/video/spotlight"

test("ship --dry-run: archive keys are immutable (master included), stable keys one hour, manifest and catalogue short; the web rendition is planned, not encoded", () => {
  const f = shipFilm("dry")
  const r = f.sp("ship", f.id, "--variant", "sd-ar", "--dry-run")
  assert.equal(r.status, 0, r.stderr)
  const j = JSON.parse(r.stdout)
  const arch = j.keys.filter((k) => k.tier === "archive"), stable = j.keys.filter((k) => k.tier === "stable")
  assert.equal(arch.length, 4)
  assert.ok(arch.every((k) => k.cache === "public, max-age=31536000, immutable"), JSON.stringify(arch))
  assert.ok(arch.some((k) => k.key.endsWith("/_v/V001/sd-ar/fb-9x16.mp4")))
  assert.ok(stable.every((k) => k.cache === "public, max-age=3600, s-maxage=31536000"))
  assert.equal(j.keys.find((k) => k.tier === "manifest").cache, "public, max-age=60, s-maxage=60")
  assert.equal(j.keys.find((k) => k.tier === "catalogue").key, "video/index.json")
  assert.ok(stable.some((k) => k.key.endsWith("/sd-ar/web-720.mp4")))
  assert.match(j.webRendition["sd-ar"].command, /libx264.*yuv420p.*\+faststart.*aac/)
  assert.ok(!existsSync(join(f.d, "web-720.mp4")), "a dry run encodes nothing")
  assert.ok(j.manifestPreview.variants[0].urls.web.endsWith("/sd-ar/web-720.mp4"))
  assert.equal(j.indexPreview.versions[0].variant, "sd-ar")
  assert.equal(f.up().length, 0)
  const nw = JSON.parse(f.sp("ship", f.id, "--variant", "sd-ar", "--dry-run", "--no-web").stdout)
  assert.equal(nw.webRendition, "skipped (--no-web)")
  assert.ok(!nw.keys.some((k) => /web-720/.test(k.key)))
})

test("ship: uploads archive then stable, the web rendition is H.264 yuv420p faststart 720 short side, verify passes, the catalogue lists every file", { skip: !hasFF && "ffmpeg not installed" }, () => {
  const f = shipFilm("full")
  writeFileSync(join(f.stub, "verify.json"), JSON.stringify({ mirror: true }))
  const r = f.sp("ship", f.id, "--variant", "sd-ar")
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const out = JSON.parse(r.stdout)
  assert.equal(out.verified, true)
  const ups = f.up().filter((u) => u.key)
  assert.equal(ups.length, 8 + 2, "four archive, four stable, manifest, catalogue")
  assert.ok(ups.slice(0, 4).every((u) => u.key.includes("/_v/V001/") && u.cache === "public, max-age=31536000, immutable"), "archive first, all immutable")
  assert.ok(ups.slice(4, 8).every((u) => !u.key.includes("/_v/") && u.cache === "public, max-age=3600, s-maxage=31536000"))
  assert.equal(ups.filter((u) => u.key?.endsWith("/sd-ar/web-720.mp4")).length, 2, "the web rendition ships to both tiers")
  const p = spawnSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", join(f.d, "web-720.mp4")], { encoding: "utf8" })
  const pr = JSON.parse(p.stdout), v = pr.streams.find((s) => s.codec_type === "video"), a = pr.streams.find((s) => s.codec_type === "audio")
  assert.equal(v.codec_name, "h264"); assert.equal(v.pix_fmt, "yuv420p"); assert.equal(Math.min(v.width, v.height), 720); assert.equal(a.codec_name, "aac")
  assert.ok(readFileSync(join(f.d, "web-720.mp4")).subarray(0, 64).includes("ftyp") && readFileSync(join(f.d, "web-720.mp4")).indexOf("moov") < readFileSync(join(f.d, "web-720.mp4")).indexOf("mdat"), "faststart: moov before mdat")
  const cat = JSON.parse(readFileSync(join(f.home, "_index", "video-index.json"), "utf8")).videos[0]
  const ver = cat.versions[0]
  assert.deepEqual(Object.keys(ver).sort(), ["archive", "captions", "durationSec", "lang", "market", "master", "poster", "revision", "variant", "web"])
  assert.ok(ver.master.endsWith("/sd-ar/fb-9x16.mp4") && ver.poster.endsWith("/poster.webp") && ver.captions.endsWith("/ar.vtt") && ver.web.endsWith("/web-720.mp4"))
  assert.ok(ver.durationSec > 1 && ver.durationSec < 3)
  assert.ok(cat.urls.manifest.endsWith("/manifest.json"), "the old key stays")
  const man = JSON.parse(readFileSync(join(f.home, f.id, "10-publishing/manifest.json"), "utf8"))
  assert.ok(man.variants[0].urls.web && man.variants[0].durationSec > 1 && man.variants[0].urls.mp4)
  // the ledger and status
  const st = JSON.parse(f.sp("status", f.id, "--json").stdout)
  assert.equal(st.verified, true); assert.equal(st.variants[0].verified, true); assert.equal(st.variants[0].stages.cdn, "done")
  assert.ok(f.pj().cdn.verify.variants["sd-ar"].files.some((x) => x.what === "archive master" && x.ok))
  // the sibling reader still understands the catalogue and the manifest
  return import("../../../scripts/video-jobs.mjs").then((m) => {
    assert.equal(m.urlsForEntry(cat).manifest, cat.urls.manifest)
    const urls = m.urlsForManifest(cat.id, man).map((x) => x.url)
    assert.ok(urls.includes(ver.master) && urls.includes(ver.poster) && urls.includes(ver.captions))
  })
})

test("ship with nothing on the CDN: the stage is not done, exit non-zero; --verify says why; a passing verify is recorded", { skip: !hasFF && "ffmpeg not installed" }, () => {
  const f = shipFilm("fail")
  const r = f.sp("ship", f.id, "--variant", "sd-ar") // no verify.json: every answer is 404
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /verify failed/)
  assert.match(r.stderr, /HTTP 404/)
  let st = JSON.parse(f.sp("status", f.id, "--json").stdout)
  assert.equal(st.verified, false); assert.equal(st.variants[0].stages.cdn, "failed")
  const v = f.sp("ship", f.id, "--verify", "--variant", "sd-ar")
  assert.notEqual(v.status, 0)
  assert.equal(JSON.parse(v.stdout).ok, false)
  // a size that differs from the local file fails, and says so
  const web = join(f.d, "web-720.mp4")
  writeFileSync(join(f.stub, "verify.json"), JSON.stringify({ mirror: true, overrides: { [`https://cdn.databayt.org/${KEYBASE}/${f.pj().slug.split("/")[1]}/sd-ar/poster.webp`]: { size: 1 } } }))
  const bad = f.sp("ship", f.id, "--verify", "--variant", "sd-ar")
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /poster: size 1, local file is 12/)
  assert.ok(existsSync(web))
  // everything answers as the local files do: the verify passes, the ledger flips, no upload happened
  writeFileSync(join(f.stub, "verify.json"), JSON.stringify({ mirror: true }))
  const before = f.up().length
  const ok = f.sp("ship", f.id, "--verify", "--variant", "sd-ar")
  assert.equal(ok.status, 0, ok.stderr)
  assert.equal(f.up().length, before)
  st = JSON.parse(f.sp("status", f.id, "--json").stdout)
  assert.equal(st.verified, true)
  assert.ok(st.verify.variants["sd-ar"].files.some((x) => x.what === "manifest" && x.ok))
})

test("ship refuses to rewrite an archived revision whose checksum differs, before anything uploads", () => {
  const f = shipFilm("immutable")
  const slug = f.pj().slug
  writeFileSync(join(f.stub, "remote.json"), JSON.stringify({ [`${KEYBASE}/${slug.split("/")[1]}/_v/V001/sd-ar/poster.webp`]: "deadbeef" }))
  const r = f.sp("ship", f.id, "--variant", "sd-ar", "--no-web")
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /never rewritten/)
  assert.match(r.stderr, /_v\/V001\/sd-ar\/poster\.webp \(remote deadbeef/)
  assert.equal(f.up().length, 0)
})

test("utm: the publish gate writes it to metadata.json, the command prints the tagged URL, nothing else is touched", () => {
  const f = shipFilm("utm")
  const mf = join(f.home, f.id, "10-publishing/metadata.json")
  writeFileSync(mf, JSON.stringify({ ...JSON.parse(readFileSync(mf, "utf8")), caption: "نص المنشور", landing: "https://hogwarts.app/ar/pricing?ref=film" }))
  // publish approval needs the master on the CDN: record the shipped state the way ship does
  const pj = f.pj(); pj.stages.cdn = { status: "done", file: "cdn:x", at: "2026-12-14T00:00:00Z" }; pj.variantStages["sd-ar"].cdn = { status: "done", file: "cdn:x", at: "2026-12-14T00:00:00Z" }
  writeFileSync(join(f.home, f.id, "project.json"), JSON.stringify(pj, null, 2))
  const a = f.sp("approve", f.id, "--gate", "publish", "--version", "V001", "--by", "tester", "--variant", "sd-ar", "--destination", "facebook")
  assert.equal(a.status, 0, a.stderr)
  const m = JSON.parse(readFileSync(mf, "utf8"))
  assert.deepEqual(m.utm, { source: "facebook", medium: "video", campaign: `${f.id}-sd-ar` })
  assert.equal(m.caption, "نص المنشور")
  const u = new URL(m.taggedUrl)
  assert.equal(u.searchParams.get("ref"), "film"); assert.equal(u.searchParams.get("utm_source"), "facebook"); assert.equal(u.searchParams.get("utm_campaign"), `${f.id}-sd-ar`)
  const t = f.sp("utm", f.id, "--variant", "sd-ar", "--url", "https://hogwarts.app/", "--destination", "instagram")
  assert.equal(t.status, 0, t.stderr)
  assert.equal(t.stdout.trim(), `https://hogwarts.app/?utm_source=instagram&utm_medium=video&utm_campaign=${f.id}-sd-ar`)
  assert.equal(f.sp("utm", f.id, "--variant", "sd-ar").status, 2)
  assert.notEqual(f.sp("utm", f.id, "--variant", "sd-ar", "--url", "nope").status, 0)
})

// ---- series: a standing approval for a daily run of films (mkan listing) --------------------------------------------
const sRoot = mkdtempSync(join(tmpdir(), "produce-series-"))
const serHome = join(sRoot, "projects")
// KUN_LOGIN is set on purpose: nothing may sign with it
const sEnv = { ...process.env, PRODUCE_HOME: serHome, PRODUCE_STUB_DIR: join(sRoot, "stub"), KUN_LOGIN: "tester" }
const sr = (...a) => spawnSync("node", [PRODUCE, ...a], { encoding: "utf8", env: sEnv })
const sPj = (id) => JSON.parse(readFileSync(join(serHome, id, "project.json"), "utf8"))
const sSave = (id, p) => writeFileSync(join(serHome, id, "project.json"), JSON.stringify(p))
const sFile = join(sRoot, "s.md")
writeFileSync(sFile, "# script")
let sN = 0
// a mkan listing film with its script stage done, in the given template
function reel(template, { script = true } = {}) {
  const r = sr("init", "--brand", "mkan", "--category", "listing", "--subject", `r${++sN}`, "--lang", "ar", "--template", template)
  assert.equal(r.status, 0, r.stderr)
  const id = JSON.parse(r.stdout).id
  if (script) assert.equal(sr("advance", id, "script", "--file", sFile).status, 0)
  return id
}
const sGates = (id) => JSON.parse(sr("status", id, "--json").stdout).gates
const signScript = (t, by = "abdout") => sr("series", "sign", "mkan", "listing", "--gate", "script", "--template", t, "--by", by)

test("series: init needs --template for a type that declares the mode, and refuses it for any other", () => {
  let r = sr("init", "--brand", "mkan", "--category", "listing", "--subject", "no-template", "--lang", "ar")
  assert.equal(r.status, 2)
  assert.match(r.stderr, /run as a series on a standing approval: pass --template <id>/)
  r = sr("init", "--brand", "hogwarts", "--category", "intro", "--subject", "t", "--lang", "ar", "--template", "card-v4")
  assert.equal(r.status, 2)
  assert.match(r.stderr, /--template only applies to a film type that runs as a series/)
  r = sr("init", "--brand", "mkan", "--category", "listing", "--subject", "bad", "--lang", "ar", "--template", "Card V4")
  assert.equal(r.status, 2)
  const id = reel("card-v4")
  assert.deepEqual(sPj(id).series, { template: "card-v4" })
  assert.equal(JSON.parse(sr("status", id, "--json").stdout).series.template, "card-v4")
  assert.deepEqual(JSON.parse(readFileSync(join(ROOT_TYPES(), "departments/video/types.json"), "utf8")).types.listing.gates, "series")
  const others = Object.entries(JSON.parse(readFileSync(join(ROOT_TYPES(), "departments/video/types.json"), "utf8")).types).filter(([k, t]) => t.gates && k !== "listing")
  assert.deepEqual(others, [], "no other type declares the mode")
})
function ROOT_TYPES() { return join(dirname(PRODUCE), "..", "..", "..", "..") }

test("series sign: every refusal, and nothing signs without --by", () => {
  const sign = (...a) => sr("series", "sign", ...a)
  let r = sign("mkan", "listing", "--gate", "script", "--template", "card-v4")
  assert.equal(r.status, 2); assert.match(r.stderr, /pass --by <login>\. Nothing fills it in/)
  r = sign("mkan", "listing", "--gate", "script", "--template", "card-v4", "--by")
  assert.equal(r.status, 2, "a bare --by is not a login")
  r = sign("mkan", "listing", "--gate", "version", "--by", "abdout")
  assert.equal(r.status, 1); assert.match(r.stderr, /version gate is never standing/)
  r = sign("mkan", "listing", "--gate", "script", "--by", "abdout")
  assert.equal(r.status, 2); assert.match(r.stderr, /per card template: pass --template/)
  r = sign("mkan", "listing", "--gate", "look", "--by", "abdout")
  assert.equal(r.status, 2)
  r = sign("mkan", "listing", "--gate", "publish", "--by", "abdout")
  assert.equal(r.status, 2); assert.match(r.stderr, /per destination: pass --destination/)
  r = sign("hogwarts", "introduction", "--gate", "script", "--template", "x", "--by", "abdout")
  assert.equal(r.status, 1); assert.match(r.stderr, /do not run on a standing approval/)
  r = sign("nowhere", "listing", "--gate", "script", "--template", "x", "--by", "abdout")
  assert.equal(r.status, 1); assert.match(r.stderr, /unknown brand "nowhere"/)
  r = sr("series", "pause", "mkan", "listing")
  assert.equal(r.status, 2)
  r = sr("series", "resume", "mkan", "listing", "--by", "abdout")
  assert.equal(r.status, 1); assert.match(r.stderr, /is not paused/)
  assert.ok(!existsSync(join(serHome, "_series", "mkan-listing.json")), "no refused command wrote a file")
})

test("series: a standing script approval covers its template, a new template is open again, nothing is written into the film", () => {
  const a = reel("card-v4"), b = reel("card-v5")
  assert.equal(sGates(a).script, null)
  assert.match(sr("advance", a, "storyboard", "--file", sFile).stderr, /script not signed for template card-v4/)
  const s = signScript("card-v4")
  assert.equal(s.status, 0, s.stderr)
  const file = JSON.parse(readFileSync(join(serHome, "_series", "mkan-listing.json"), "utf8"))
  assert.deepEqual(Object.keys(file), ["brand", "type", "paused", "templates", "publish"])
  assert.equal(file.paused, null)
  assert.deepEqual(Object.keys(file.templates["card-v4"].script).sort(), ["at", "by"])
  assert.equal(file.templates["card-v4"].script.by, "abdout")
  assert.equal(sGates(a).script.series, "mkan-listing")
  assert.equal(sGates(a).script.by, "abdout")
  assert.equal(sGates(b).script, null, "card-v5 has no approval")
  assert.deepEqual(sPj(a).approvals, [], "nothing is written into the film")
  assert.match(sr("status", a).stdout, /script signed by abdout \(series\)/)
  assert.match(sr("issue", a).stdout, /script — approved by abdout \(series\)/)
  assert.match(sr("issue", b).stdout, /script — waiting \(script not signed for template card-v5\)/)
  // the stage past the gate no longer says the script gate waits
  assert.doesNotMatch(sr("advance", a, "storyboard", "--file", sFile).stderr, /needs the signed script/)
  // a film's own approval still wins
  assert.equal(sr("approve", b, "--gate", "script", "--version", "V001", "--by", "sedon").status, 0)
  assert.equal(sGates(b).script.by, "sedon"); assert.equal(sGates(b).script.series, undefined)
})

test("series pause: both templates wait with the plain sentence, resume restores them, the file keeps who and why", () => {
  const a = reel("card-v4"), b = reel("card-v6")
  assert.equal(signScript("card-v4").status, 0); assert.equal(signScript("card-v6", "sedon").status, 0)
  assert.ok(sGates(a).script && sGates(b).script)
  const p = sr("series", "pause", "mkan", "listing", "--by", "abdout", "--why", "ban wave")
  assert.equal(p.status, 0, p.stderr)
  assert.equal(sGates(a).script, null); assert.equal(sGates(b).script, null)
  assert.match(sr("status", a).stdout, /the mkan listing series is paused by abdout/)
  assert.match(sr("advance", a, "storyboard", "--file", sFile).stderr, /the mkan listing series is paused by abdout/)
  const st = JSON.parse(sr("series", "status", "mkan", "listing", "--json").stdout)
  assert.equal(st.paused.by, "abdout"); assert.equal(st.paused.why, "ban wave")
  assert.ok(st.waitingFilms >= 2)
  assert.match(sr("series", "status").stdout, /PAUSED by abdout .*ban wave/)
  assert.equal(sr("series", "resume", "mkan", "listing", "--by", "abdout").status, 0)
  assert.ok(sGates(a).script && sGates(b).script)
  assert.equal(JSON.parse(readFileSync(join(serHome, "_series", "mkan-listing.json"), "utf8")).paused, null)
})

test("series version gate: per film, needs --consent, the record keeps it; --consent on a non-series film is ignored", () => {
  const id = reel("card-v4")
  const d = join(serHome, id)
  const master = join(d, "08-render/masters/master.mp4"), qa = join(d, "09-quality/qa-report.md")
  writeFileSync(master, "master-bytes"); writeFileSync(qa, "ok")
  assert.equal(sr("advance", id, "render", "--file", master, "--force").status, 0)
  assert.equal(sr("advance", id, "qa", "--file", qa, "--verdict", "pass", "--force").status, 0)
  let r = sr("approve", id, "--gate", "version", "--version", "V001", "--by", "abdout")
  assert.equal(r.status, 1); assert.match(r.stderr, /version gate of a series film is the owner of the listing's consent/)
  assert.deepEqual(sPj(id).approvals, [])
  r = sr("approve", id, "--gate", "version", "--version", "V001", "--consent", "--by", "abdout")
  assert.equal(r.status, 1, "a flag is not a consent reference")
  r = sr("approve", id, "--gate", "version", "--version", "V001", "--by", "abdout", "--consent", "consent/owner-77")
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(r.stdout).consent, "consent/owner-77")
  assert.equal(sPj(id).approvals.at(-1).consent, "consent/owner-77")
  assert.ok(sPj(id).approvals.at(-1).masterSha, "the master hash is still recorded")
  // a film that is not a series film: --consent is no error and not recorded
  const h = JSON.parse(sr("init", "--brand", "hogwarts", "--category", "intro", "--subject", "plain", "--lang", "ar").stdout).id
  const hm = join(serHome, h, "08-render/masters/master.mp4"), hq = join(serHome, h, "09-quality/qa-report.md")
  writeFileSync(hm, "m"); writeFileSync(hq, "ok")
  sr("advance", h, "render", "--file", hm, "--force"); sr("advance", h, "qa", "--file", hq, "--verdict", "pass", "--force")
  r = sr("approve", h, "--gate", "version", "--version", "V001", "--by", "abdout", "--consent", "whatever")
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(r.stdout).consent, undefined)
})

test("series publish: standing per destination, and never a way round the film's own version gate", () => {
  const id = reel("card-v4")
  // the film's destination is its lane's platform, with no hand edit: a TikTok reel publishes to tiktok
  assert.equal(JSON.parse(readFileSync(join(serHome, id, "10-publishing/metadata.json"), "utf8")).destination, "tiktok")
  assert.equal(sr("series", "sign", "mkan", "listing", "--gate", "publish", "--destination", "TikTok", "--by", "abdout").status, 0) // case does not matter
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(serHome, "_series", "mkan-listing.json"), "utf8")).publish), ["tiktok"])
  const mf = join(serHome, id, "10-publishing/metadata.json")
  writeFileSync(mf, JSON.stringify({ ...JSON.parse(readFileSync(mf, "utf8")), caption: "A home in Khartoum" }))
  assert.equal(sGates(id).publish, null, "the version is not approved: the standing publish does not apply")
  assert.match(sr("advance", id, "publish", "--file", sFile).stderr, /version of this series film is not approved yet/)
  const p = sPj(id)
  p.approvals.push({ gate: "version", version: "V001", by: "abdout", at: new Date().toISOString(), consent: "c-1" })
  p.stages.cdn = { status: "done", at: new Date().toISOString() }
  sSave(id, p)
  assert.equal(sGates(id).publish.series, "mkan-listing")
  assert.equal(sGates(id).publish.by, "abdout")
  const other = sr("series", "sign", "mkan", "listing", "--gate", "publish", "--destination", "elsewhere", "--by", "abdout")
  assert.equal(other.status, 0)
  const m = join(serHome, id, "10-publishing/metadata.json")
  writeFileSync(m, JSON.stringify({ ...JSON.parse(readFileSync(m, "utf8")), destination: "unsigned-place" }))
  assert.equal(sGates(id).publish, null)
  assert.equal(sGates(id).publish, null, "a destination nobody signed")
  assert.match(sr("advance", id, "publish", "--file", sFile).stderr, /publish not signed for destination unsigned-place/)
})

test("series stalled and video-jobs: one row per series gate and template, a film at its own version gate stays per film", () => {
  const home2 = join(sRoot, "projects2"), e2 = { ...sEnv, PRODUCE_HOME: home2 }
  const r2 = (...a) => spawnSync("node", [PRODUCE, ...a], { encoding: "utf8", env: e2 })
  const ids = []
  for (let i = 0; i < 4; i++) {
    const t = i === 3 ? "card-v9" : "card-v4"
    const id = JSON.parse(r2("init", "--brand", "mkan", "--category", "listing", "--subject", `q${i}`, "--lang", "ar", "--template", t).stdout).id
    assert.equal(r2("advance", id, "script", "--file", sFile).status, 0)
    ids.push(id)
  }
  // film 2 has its own script yes and has passed QA: it waits at the version gate by itself
  assert.equal(r2("approve", ids[2], "--gate", "script", "--version", "V001", "--by", "sedon").status, 0)
  const pj = join(home2, ids[2], "project.json"), p = JSON.parse(readFileSync(pj, "utf8"))
  p.stages.qa = { status: "passed", at: new Date().toISOString(), file: "x" }
  writeFileSync(pj, JSON.stringify(p))
  for (const id of ids) { const f = join(home2, id, "project.json"), q = JSON.parse(readFileSync(f, "utf8")); q.stages.script.at = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString(); if (q.stages.qa) q.stages.qa.at = q.stages.script.at; writeFileSync(f, JSON.stringify(q)) }
  const rows = JSON.parse(r2("stalled", "--hours", "0", "--json").stdout)
  const v4 = rows.filter((x) => x.series && x.template === "card-v4")
  assert.equal(v4.length, 1); assert.equal(v4[0].id, "mkan-listing", "a reader that prints x.id (aware.mjs) still gets a name"); assert.equal(v4[0].films, 2); assert.deepEqual(v4[0].ids.sort(), [ids[0], ids[1]].sort())
  assert.equal(v4[0].text, "mkan listing series: script not signed for template card-v4 (2 films wait)")
  assert.equal(v4[0].fix, "series sign mkan listing --gate script --template card-v4 --by <login>")
  assert.equal(rows.filter((x) => x.series && x.template === "card-v9")[0].films, 1)
  assert.deepEqual(rows.filter((x) => !x.series).map((x) => [x.id, x.gate]), [[ids[2], "version"]])
  assert.match(r2("stalled", "--hours", "0").stdout, /mkan listing series: script not signed for template card-v4 \(2 films wait\)/)
  const st = JSON.parse(r2("series", "status", "mkan", "listing", "--json").stdout)
  assert.equal(st.films, 4); assert.equal(st.waitingFilms, 3)
  // a paused series: one row whatever the template
  assert.equal(r2("series", "sign", "mkan", "listing", "--gate", "script", "--template", "card-v4", "--by", "abdout").status, 0)
  assert.equal(r2("series", "pause", "mkan", "listing", "--by", "abdout").status, 0)
  const paused = JSON.parse(r2("stalled", "--hours", "0", "--json").stdout).filter((x) => x.series)
  assert.equal(paused.length, 1); assert.equal(paused[0].films, 3)
  assert.match(paused[0].text, /^the mkan listing series is paused by abdout \(3 films wait\)$/)
  // video-jobs gates reads the same rows
  const vj = spawnSync("node", [join(ROOT_TYPES(), ".claude/scripts/video-jobs.mjs"), "gates", "--hours", "1", "--json"], { encoding: "utf8", env: e2 })
  const g = JSON.parse(vj.stdout).gates
  assert.equal(g.filter((x) => x.series).length, 1)
  assert.match(g.find((x) => x.series).command, /produce\.mjs series resume mkan listing --by <login>$/)
  assert.equal(g.filter((x) => x.id === ids[2]).length, 1)
})

test("_series is not a film: list, status, index and the stalled walk skip it", () => {
  assert.ok(existsSync(join(serHome, "_series")))
  writeFileSync(join(serHome, "_series", "project.json"), JSON.stringify({ id: "_series", brand: "mkan", category: "listing", approvals: [], stages: {}, version: "V001" }))
  try {
    assert.ok(!JSON.parse(sr("list", "--json").stdout).some((x) => x.id === "_series" || x.dir.endsWith("_series")))
    assert.ok(!sr("list").stdout.includes("_series"))
    const out = join(sRoot, "index.json")
    assert.equal(sr("index", "--out", out).status, 0)
    assert.ok(!JSON.parse(readFileSync(out, "utf8")).videos.some((v) => v.id === "_series"))
    assert.ok(!sr("stalled", "--hours", "0").stdout.includes("_series"))
  } finally { rmSync(join(serHome, "_series", "project.json")) }
  assert.notEqual(sr("status", "_series").status, 0)
  assert.match(sr("status", "_series").stderr, /no project _series/)
})

// ---- one stage table: departments/video/stages.json, with a generated copy for a machine without it -----------------
test("the stage table is stages.json: a deliverable changed there is the one status and advance ask for", () => {
  const repoRoot = join(dirname(PRODUCE), "..", "..", "..", "..")
  const kunDir = join(gHome, "kun-stages")
  mkdirSync(join(kunDir, "departments"), { recursive: true })
  symlinkSync(join(repoRoot, ".claude"), join(kunDir, ".claude"))
  symlinkSync(join(repoRoot, "content"), join(kunDir, "content"))
  cpSync(join(repoRoot, "departments", "video"), join(kunDir, "departments", "video"), { recursive: true })
  const sf = join(kunDir, "departments", "video", "stages.json")
  const doc = JSON.parse(readFileSync(sf, "utf8"))
  doc.stages.find((s) => s.key === "research").file = "02-research/notes.md"
  writeFileSync(sf, JSON.stringify(doc))
  const id = gNew("stagetable")
  const sp = (...a) => spawnSync("node", [PRODUCE, ...a], { encoding: "utf8", env: { ...gEnv, KUN_DIR: kunDir } })
  const list = JSON.parse(sp("status", id, "--json").stdout).stage_list
  assert.equal(list.find((s) => s.key === "research").file, "02-research/notes.md")
  assert.deepEqual(list.map((s) => s.key), doc.stages.map((s) => s.key))
  assert.match(sp("advance", id, "research").stderr, /expected 02-research\/notes\.md/)
  // the repo's own table is untouched by the copy above
  assert.equal(JSON.parse(gp("status", id, "--json").stdout).stage_list.find((s) => s.key === "research").file, "02-research/product-research.md")
})

test("with no department data anywhere (an installed copy, no kun checkout) the built-in copy gives the same 14 stages", () => {
  const id = gNew("nodept")
  const here = JSON.parse(gp("status", id, "--json").stdout).stage_list.map((s) => [s.key, s.n, s.file])
  assert.equal(here.length, 14)
  // <root>/.claude/skills/produce is a real copy and <root>/departments does not exist; KUN_DIR has no departments either
  const root3 = join(gHome, "installed-bare")
  mkdirSync(join(root3, ".claude", "skills"), { recursive: true })
  cpSync(join(dirname(PRODUCE), ".."), join(root3, ".claude", "skills", "produce"), { recursive: true })
  symlinkSync(join(dirname(PRODUCE), "..", "..", "edit"), join(root3, ".claude", "skills", "edit"))
  const bare = join(gHome, "kun-bare")
  mkdirSync(bare, { recursive: true })
  assert.ok(!existsSync(join(root3, "departments")) && !existsSync(join(bare, "departments")))
  const r = spawnSync("node", [join(root3, ".claude/skills/produce/scripts/produce.mjs"), "status", id, "--json"], { encoding: "utf8", env: { ...gEnv, KUN_DIR: bare } })
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(JSON.parse(r.stdout).stage_list.map((s) => [s.key, s.n, s.file]), here)
})

// ---- a film led by its own track, for a brand whose media stays off the CDN ------------------------------------
test("from-reference --music: stereo track + beat map; storyboard length, licence and closed CDN are held", { skip: !hasFfmpeg && "ffmpeg not installed" }, () => {
  const home = join(root, "music-projects"), bin = join(root, "music-bin")
  mkdirSync(bin, { recursive: true })
  // a stand-in for uv: writes the file named after -o
  writeFileSync(join(bin, "uv"), "#!/bin/sh\nwhile [ $# -gt 0 ]; do [ \"$1\" = \"-o\" ] && echo '{\"phrases\":[]}' > \"$2\"; shift; done\n", { mode: 0o755 })
  const e = { ...env, PRODUCE_HOME: home, PRODUCE_BEATGRID: join(bin, "uv"), PATH: `${bin}:${process.env.PATH}` }
  const sp = (...a) => spawnSync(process.execPath, [PRODUCE, ...a], { encoding: "utf8", env: e })
  const video = join(root, "song.mp4")
  spawnSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=3", "-shortest", "-ac", "2", "-pix_fmt", "yuv420p", video])
  const init = sp("init", "--brand", "sajiyah", "--category", "music", "--subject", "song", "--lang", "ar")
  assert.equal(init.status, 0, init.stderr)
  const id = JSON.parse(init.stdout).id
  assert.equal(id, "sajiyah-music-song-v001")
  const load = () => JSON.parse(readFileSync(join(home, id, "project.json"), "utf8"))
  assert.equal(load().stages.cdn.status, "skipped", "a closed brand does not wait on the CDN stage")
  assert.notEqual(sp("from-reference", id, video, "--music", "--voiceover").status, 0, "one leader only")
  const r = sp("from-reference", id, video, "--music")
  assert.equal(r.status, 0, r.stderr)
  const m = load().music
  assert.deepEqual([m.file, m.map, m.channels, m.licence], ["07-audio/music/source.wav", "02-research/reference/audiomap.json", 2, null])
  assert.ok(Math.abs(m.durationSec - 3) < 0.1, String(m.durationSec))
  // the storyboard is as long as the track
  const shots = (s) => writeFileSync(join(home, id, "04-storyboard/shot-list.json"), JSON.stringify({ id, scenes: [{ id: "s1", durationS: s, narration: {}, visual: "v", camera: "c", source: { type: "3d", ref: "r" }, transition: "cut", sound: "track", illustrative: true }] }))
  shots(2)
  const short = sp("advance", id, "storyboard", "--file", "04-storyboard/shot-list.json", "--force")
  assert.notEqual(short.status, 0)
  assert.match(short.stderr, /must match within 0\.1s/)
  shots(m.durationSec)
  const good = sp("advance", id, "storyboard", "--file", "04-storyboard/shot-list.json", "--force")
  assert.equal(good.status, 0, good.stderr)
  // no licence, no publish; a recorded one opens the gate without a CDN copy
  const pf = join(home, id, "project.json"), p = load()
  p.approvals.push({ gate: "version", version: p.version, by: "tester", at: "2026-12-29T00:00:00Z" })
  writeFileSync(pf, JSON.stringify(p))
  const pub = () => sp("approve", id, "--gate", "publish", "--version", p.version, "--by", "tester", "--destination", "instagram")
  assert.match(pub().stderr, /no licence on record/)
  assert.equal(sp("set", id, "licence", "written yes from the owner, 2026-12-29").status, 0)
  const ok = pub()
  assert.equal(ok.status, 0, ok.stderr)
  // nothing leaves for the CDN
  const ship = sp("ship", id)
  assert.notEqual(ship.status, 0)
  assert.match(ship.stderr, /stays off the public CDN/)
  assert.match(sp("mirror", id, "--stage", "audio", "--create").stderr, /stays off the public CDN/)
})
