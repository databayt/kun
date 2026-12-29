#!/usr/bin/env node
// produce — the video factory's project ledger. It creates a production project, records each of the
// 14 stages, holds the human gates, and ships an approved master to the CDN video tier. It does not
// make video: every stage's work is done by the existing skill named in SKILL.md.
//
//   produce init --brand hogwarts|mkan|kun|databayt|sajiyah --category <film type: introduction|feature|tutorial|…> [--subject <slug, default = the type's default>] [--lang ar,en] [--title "…"]
//        (the category is normalised through types.json aliases and must be a type the brand has; id = <brand>-<type>-<subject>-v<NNN>)
//        (the type's lane rides along: its `defaults` are kept in project.json as laneDefaults and `lock` applies them at plan.picks level;
//        the stages of its recipe.skip are recorded as status "skipped": done and not needed for next, status and the issue)
//   produce types [--brand b] [--json]             the brand's film types, subject hints, defaults and the URL pattern
//        [--identity <brand-kit key, default = the brand>] [--audience "…"] [--objective "…"]
//        [--markets sa,ae,eg,sd] [--slug <stable CDN slug, default = <type>/<subject>>]
//   produce set <ID> identity <brand-kit key>      (change which brand-kit face appears on film)
//   produce set <ID> ratio 9:16 | platform Facebook | dialect sudanese   (the film's own choice wins over its type's lane defaults and over markets.json; init takes --ratio --platform --dialect too)
//   produce lines <ID> [--variant <v>] [--json] [--out <file>]   the script's beats table, Voice column, as the ordered lines voice.mjs takes (read-only unless --out)
//   produce set <ID> slug <slug>  |  set <ID> markets sa,ae,eg,sd   (markets: content/media/markets.json)
//   produce status <ID>                            shared stages, then a variant x per-variant-stage grid + predicted URLs
//   produce advance <ID> <stage> --file <deliverable> [--verdict pass|fail] [--variant <v>] [--force]   (--variant for audio edit render qa publish)
//        script: every CAPTURE path in the script must exist under ~/media/<repo>/ · storyboard: needs the signed script (--force skips both)
//   produce approve <ID> --version Vnnn --by <login> [--gate script|version|publish] [--variant <v>|--all] [--destination facebook] [--issue databayt/x#n]
//   produce cost <ID> --item <what> --usd <n> [--note "…"]
//   produce issue <ID> [--repo databayt/kun] [--create] [--sync]   the FILM issue (tracker); no flag = print the draft
//   produce order <ID> <formula-id> --to <login> [--set k=v]… [--after ref,ref] [--create]   a WORK ORDER issue for one person
//   produce submit <issue-ref> <file>… [--summary "…"] [--next "…"] [--stage s] [--create]   upload deliverables + receipt comment
//   (set PRODUCE_STUB_DIR=<dir> to stub gh, the CDN uploader and station in tests: calls are logged to <dir>/gh.log + upload.log)
//   produce lock <ID> --all [--plan <file>] [--set k=v]… | lock <ID> <stage> [--set k=v]… [--spec <file>]   [--by <login>] [--no-sync] [--json]
//        write 00-plan/<NN>-<stage>.spec.{json,md}, record project.json locks, recompile 00-plan/plan.{json,md}; heavy stages need a lock
//   produce unlock <ID> <stage>  |  produce plan <ID> [--json]   drop one lock (spec files stay) / recompile the plan
//   produce mirror <ID> [--stage <s>] [--create]   upload stage folders to work/<ID>/ref/<path> (draft without --create; never 08-render, fonts, >50 MB)
//   produce url <ID> --path <relative path>        the CDN URL of any film file (work/<ID>/ref/<path>)
//   produce url <ID> [--variant <v>]               predicted stable + archive CDN URLs, before anything renders
//   produce build <ID> --variant <v>|--all [--dry-run] [--force]   piece.mjs -> assemble.mjs per variant (skips unchanged inputs)
//   produce ship <ID> [--variant <v>|--all] [--dry-run] [--no-web]   archive (immutable) then stable keys, the web rendition, the manifest and the catalogue; ends with a verify
//   produce ship <ID> --verify [--variant <v>|--all]   no upload: request every shipped file, check status, type and size, and that video/index.json lists the film; recorded in the ledger
//   produce utm <ID> --variant <v> --url <landing> [--destination <d>]   print the landing URL tagged utm_source/utm_medium/utm_campaign (read-only)
//   produce init … --template <id>                  a series film (a type whose types.json entry says gates: "series", today mkan listing) needs it; any other type refuses it
//   produce series status [<brand> <type>] [--json]   every series, or one: its templates, who signed what, paused or not, how many films wait on a missing standing approval
//   produce series sign <brand> <type> --gate script|look --template <id> --by <login> [--issue databayt/x#n]
//   produce series sign <brand> <type> --gate publish --destination <d> --by <login> [--issue databayt/x#n]
//   produce series pause <brand> <type> --by <login> [--why "<text>"]  |  produce series resume <brand> <type> --by <login>
//        a series film's script, look and publish gates fall back to the standing approval in <HOME>/_series/<brand>-<type>.json; its version gate stays per film
//        and needs `approve --gate version … --consent <ref>`. A person signs: no command here fills in --by.
//   produce index [--out <file>]
//   produce validate <project.json|shot-list.json>
//   produce init … --from-reference <video>        also copy the video to 02-research/reference/, transcribe it (mlx_whisper), cut a contact sheet, seed 03-script/script.md
//   produce from-reference <ID> <video>            the same seeding on an existing project (no init)
//   produce from-reference <ID> <video> --music    a film led by a track: the stereo song and its beat map, no transcript; the storyboard must then be as long as the track
//   produce set <ID> licence "<who allowed it, where the yes is>"   the source track's rights; the publish gate refuses without it
//        --voiceover [--variant <v>|--all]          also extract the video's audio as 48 kHz mono wav to 07-audio/voiceover/<variant>.wav and
//                                                   record it in project.json `voice` as the voice source (a single-variant project needs no --variant)
//   produce status <ID> --json                     shared stages, variant grid, gates, next, predicted URLs, and the shot-list / asset-manifest paths
//   produce list [--json] [--repo <line>]          every project, newest first, with its next stage
//   produce stalled [--hours 48] [--json]         every film whose next action is a human gate (script|look|version|publish) waiting longer than N hours
//   produce friction [--create] [--repo databayt/kun]   the unfiled bullets of every 09-quality/friction.md as one issue draft; --create files it and remembers the items
//   produce doc <ID> <plan|script|storyboard|look> [--file <rel>] [--json]   read-only: a stage Markdown file as a ready Claude Docs payload (birth + fills + the record command); the agent makes the MCP calls
//   produce readiness [--fix] [--json]             tool/runtime/disk/power/MCP/key check; exit 0 when every critical row passes
//
// Projects live in ~/media/_projects/<ID>/ (outside every repo; override with PRODUCE_HOME).
// A project with markets has variants <market>-<lang> (sa-ar, eg-en). Stages request..visual are shared; audio edit
// render qa approval cdn publish are per variant (project.json variantStages[<variant>][<stage>]).
// CDN keys, variant mode (stable slug, not the dated ID):
//   (slug = <type>/<subject>)
//   <cdn>/video/<slug>/<variant>/{fb-9x16.mp4,web-720.mp4,poster.webp,<lang>.vtt}   stable (one-hour cache), overwritten on re-approval + invalidated
//   <cdn>/video/<slug>/manifest.json                                     every shipped variant (60 s)
//   <cdn>/video/<slug>/_v/<Vnnn>/<variant>/…                             immutable archive per revision: every object one-year immutable, never rewritten
// Legacy keys (projects without markets): <brand>/video/<ID>/{master.mp4,fb-16x9.mp4,…,manifest.json}, plus video/index.json.
// The existing <ns>/<lang>/<flow>/video.mp4 keys are untouched (publish.mjs modes unchanged).
import { spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, rmSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { createRequire } from "node:module"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { createHash } from "node:crypto"
import { CDN_BUCKET, CDN_HOST, CONTENT_TYPE, FFMPEG, KUN_DIR, brand as loadBrand, probe, sh, sha8 } from "../../edit/scripts/media/rt.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))
const SCHEMA = join(HERE, "..", "schema")
const PUBLISH = join(HERE, "..", "..", "edit", "scripts", "media", "publish.mjs")
const HOME = process.env.PRODUCE_HOME || join(homedir(), "media", "_projects")

// Production lines, by their full names — never an abbreviation (Abdout 2026-11-21).
const BRANDS = new Set(["hogwarts", "mkan", "kun", "databayt", "sajiyah"])

// The 14 stages: key, order and deliverable (relative to the film's folder). departments/video/stages.json is the one table,
// and this file reads it. The copy below is what a machine without the department data runs on (an installed skill with no
// kun checkout). `node .claude/scripts/station.mjs lint --write` writes it and the lint fails when it differs from
// stages.json, so never edit it by hand.
// stages:fallback:start
const STAGES_FALLBACK = [
  ["request", "01-brief/request.json"],
  ["research", "02-research/product-research.md"],
  ["brief", "01-brief/creative-brief.md"],
  ["script", "03-script/script.md"],
  ["storyboard", "04-storyboard/shot-list.json"],
  ["assets", "05-assets/asset-manifest.json"],
  ["visual", "06-production/visual-manifest.json"],
  ["audio", "07-audio/audio-package.json"],
  ["edit", "06-production/editing/edit-project.json"],
  ["render", "08-render/masters/master.mp4"],
  ["qa", "09-quality/qa-report.md"],
  ["approval", null],
  ["cdn", null],
  ["publish", "10-publishing/publishing-record.md"],
]
// stages:fallback:end
// A stage with no deliverable is closed by a command; this is what `status` and `advance` print in the file's place.
const CLOSED_BY = { approval: "(approve --version)", cdn: "(ship)" }
function stageRows() {
  for (const base of [KUN_DIR, join(HERE, "..", "..", "..", "..")]) {
    try {
      const rows = JSON.parse(readFileSync(join(base, "departments", "video", "stages.json"), "utf8")).stages
      if (Array.isArray(rows) && rows.length && rows.every((r) => typeof r?.key === "string")) return rows.map((r) => [r.key, typeof r.file === "string" ? r.file : null])
    } catch { /* not here: try the next place, then the copy */ }
  }
  return STAGES_FALLBACK
}
export const STAGES = stageRows().map(([key, file], i) => ({ key, n: String(i + 1).padStart(2, "0"), file: file ?? CLOSED_BY[key] ?? `(${key})` }))
const STAGE_KEYS = STAGES.map((s) => s.key)
// The public-issue guard is optional: a machine that was not updated has no guard file, and the video line must still run.
let COMMISSION = /commission|revenue[\s-]*share|% of (?:the )?(?:first[- ]year )?revenue|عمولة|عمولات|حصة من الإيرادات/i
let refusePublic = () => null
try { ({ refusePublic, COMMISSION } = await import(new URL("../../../scripts/lib/public-guard.mjs", import.meta.url))) } catch { /* keep the local fallbacks */ }
const PER_VARIANT = ["audio", "edit", "render", "qa", "approval", "cdn", "publish"]
const HEAVY = new Set(["visual", "audio", "edit", "render"]) // expensive: need the script sign-off first
const FOLDERS = [
  "00-plan", "01-brief", "02-research", "03-script", "04-storyboard",
  "05-assets/screen-recordings", "05-assets/images", "05-assets/generated-video", "05-assets/3d", "05-assets/graphics", "05-assets/audio",
  "06-production/blender", "06-production/filmcraft", "06-production/editing",
  "07-audio/voiceover", "07-audio/music", "07-audio/sound-effects",
  "08-render/previews", "08-render/masters", "08-render/delivery",
  "09-quality", "10-publishing",
]

// ---- helpers ---------------------------------------------------------------------------------
const die = (m, code = 1) => {
  console.error(`produce: ${m}`)
  process.exit(code)
}
const argv = process.argv.slice(2)
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def
}
const has = (name) => argv.includes(`--${name}`)
const optAll = (name) => argv.flatMap((a, i) => (a === `--${name}` && i + 1 < argv.length ? [argv[i + 1]] : []))
const VALUE_FLAGS = new Set(["markets", "slug", "variant", "brand", "category", "subject", "lang", "title", "version", "by", "gate", "destination", "issue", "file", "verdict", "item", "usd", "note", "repo", "out", "identity", "audience", "objective", "from-reference", "to", "set", "after", "summary", "next", "stage", "items", "plan", "spec", "path", "ratio", "platform", "dialect", "url", "template", "consent", "why"])
const pos = () => {
  const out = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      if (VALUE_FLAGS.has(argv[i].slice(2))) i++
      continue
    }
    out.push(argv[i])
  }
  return out
}
const now = () => new Date().toISOString()
const slug = (s) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "")
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"))
const writeJson = (p, o) => writeFileSync(p, JSON.stringify(o, null, 2) + "\n")
const sha256 = (f) => createHash("sha256").update(readFileSync(f)).digest("hex").slice(0, 16)
const sha256Full = (f) => createHash("sha256").update(readFileSync(f)).digest("hex")
// who is acting: --by, else KUN_LOGIN, else the git user, else $USER
const actor = () => opt("by") || process.env.KUN_LOGIN || spawnSync("git", ["config", "user.name"], { encoding: "utf8" }).stdout.trim() || process.env.USER || "unknown"

// A small JSON-schema subset (type, enum, pattern, required, properties, items, minItems) — enough for
// the two shipped schemas, zero dependencies (the skill is copied to ~/.claude/skills, where kun's zod is out of reach).
export function validate(value, schema, path = "$") {
  const errs = []
  const types = [].concat(schema.type ?? [])
  const kind = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v)
  if (types.length) {
    const k = kind(value)
    if (!types.some((t) => t === k || (t === "number" && k === "integer"))) return [`${path}: expected ${types.join("|")}, got ${k}`]
  }
  if (schema.enum && !schema.enum.includes(value)) errs.push(`${path}: "${value}" not in [${schema.enum.join(", ")}]`)
  if (schema.pattern && typeof value === "string" && !new RegExp(schema.pattern).test(value)) errs.push(`${path}: "${value}" does not match ${schema.pattern}`)
  if (Array.isArray(value)) {
    if (schema.minItems && value.length < schema.minItems) errs.push(`${path}: needs at least ${schema.minItems} item(s)`)
    if (schema.items) value.forEach((v, i) => errs.push(...validate(v, schema.items, `${path}[${i}]`)))
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const r of schema.required ?? []) if (!(r in value)) errs.push(`${path}: missing "${r}"`)
    for (const [k, s] of Object.entries(schema.properties ?? {})) if (k in value) errs.push(...validate(value[k], s, `${path}.${k}`))
  }
  return errs
}
const schemaOf = (name) => readJson(join(SCHEMA, `${name}.schema.json`))

// The hard rules, checked on the shot list: real UI only for product claims; generated scenes are illustrative.
function shotListRules(sl) {
  const errs = []
  for (const s of sl.scenes ?? []) {
    if (s.productClaim && s.source?.type !== "capture") errs.push(`scene ${s.id}: productClaim needs source.type=capture (real product UI), got ${s.source?.type}`)
    if (["ai", "3d"].includes(s.source?.type) && s.illustrative !== true) errs.push(`scene ${s.id}: generated (${s.source.type}) scenes must set illustrative:true`)
  }
  return errs
}

// content/media/<name>: KUN_DIR first (works from the installed ~/.claude/skills copy), then the repo-relative path
function contentFile(name) {
  for (const base of [KUN_DIR, join(HERE, "..", "..", "..", "..")]) {
    const f = join(base, "content", "media", name)
    if (existsSync(f)) return f
  }
  return join(KUN_DIR, "content", "media", name)
}

// identity = which brand-kit face appears on film; must be a key of brand-kit.json brands or production.
function checkIdentity(id) {
  const kit = readJson(contentFile("brand-kit.json"))
  const keys = new Set([...Object.keys(kit.brands ?? {}), ...Object.keys(kit.production ?? {})].filter((k) => !k.startsWith("$")))
  if (!keys.has(id)) die(`unknown identity "${id}" — not a key in brand-kit.json (${[...keys].join(", ")})`, 2)
  return id
}

// ---- markets + variants ------------------------------------------------------------------------
const MARKETS_FILE = contentFile("markets.json")
const loadMarkets = () => Object.fromEntries(Object.entries(readJson(MARKETS_FILE)).filter(([k]) => k !== "readme" && !k.startsWith("$")))
function parseMarkets(csv) {
  const M = loadMarkets()
  const ids = String(csv).split(",").map((s) => s.trim()).filter(Boolean)
  const bad = ids.filter((m) => !M[m])
  if (!ids.length || bad.length) die(`unknown market(s) ${bad.join(",") || "(none given)"} — known: ${Object.keys(M).join(", ")} (content/media/markets.json)`, 2)
  return [...new Set(ids)]
}
// no markets -> one variant per language, market null, id = lang (the old single-lang shape)
function deriveVariants(marketIds, langs) {
  if (!marketIds?.length) return langs.map((l) => ({ id: l, market: null, lang: l }))
  const M = loadMarkets(), out = []
  for (const m of marketIds) for (const l of M[m].langs) if (!langs || langs.includes(l)) out.push({ id: `${m}-${l}`, market: m, lang: l })
  if (!out.length) die(`markets ${marketIds.join(",")} have no language in ${langs.join(",")}`, 2)
  return out
}
// a slug is `<type>/<subject>`: one or two lowercase segments, joined by a single slash
const checkSlug = (s) => (/^[a-z0-9]+(-[a-z0-9]+)*(\/[a-z0-9]+(-[a-z0-9]+)*)?$/.test(s) ? s : die(`slug "${s}" must be lowercase a-z, 0-9 and hyphens, with at most one "/" (<type>/<subject>)`, 2))
const slugOf = (p) => p.slug ?? p.category.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") // films made before types.json carry no slash
const variantsOf = (p) => p.variants ?? deriveVariants(null, p.langs)
const variantMode = (p) => Array.isArray(p.markets) && p.markets.length > 0
const vst = (p, v, k) => p.variantStages?.[v]?.[k]
const setV = (p, v, k, val) => { ((p.variantStages ??= {})[v] ??= {})[k] = val }
const delV = (p, v, k) => { if (p.variantStages?.[v]) delete p.variantStages[v][k] }
const vdone = (p, v, k) => ["done", "passed"].includes(vst(p, v, k)?.status)
const variantList = (p) => variantsOf(p).map((v) => v.id).join(", ")
// --variant <v> | --all | the only variant; else error with the list
function selectVariants(p, { optional = false } = {}) {
  const vs = variantsOf(p)
  if (has("all")) return vs
  const name = opt("variant")
  if (name) {
    const v = vs.find((x) => x.id === name)
    return v ? [v] : die(`unknown variant "${name}" — this project has: ${variantList(p)}`, 2)
  }
  if (vs.length === 1) return vs
  if (optional) return vs
  return die(`this project has ${vs.length} variants — pass --variant <v> or --all. Variants: ${variantList(p)}`, 2)
}
const dirOf = (id) => join(HOME, id)
function load(id) {
  if (!id) die("missing <ID>", 2)
  const f = join(dirOf(id), "project.json")
  if (!existsSync(f)) die(`no project ${id} (looked in ${f})`)
  return readJson(f)
}
function save(p) {
  const errs = validate(p, schemaOf("project"))
  if (errs.length) die(`project.json would be invalid:\n  ${errs.join("\n  ")}`)
  writeJson(join(dirOf(p.id), "project.json"), p)
}
const resolveIn = (p, file) => (isAbsolute(file) ? file : join(dirOf(p.id), file))
const rel = (p, file) => (resolve(file).startsWith(dirOf(p.id) + "/") ? resolve(file).slice(dirOf(p.id).length + 1) : resolve(file))
const approval = (p, gate, version = p.version) => p.approvals.filter((a) => a.gate === gate && a.version === version).at(-1)
const done = (p, k) => ["done", "passed"].includes(p.stages[k]?.status)
// A skipped stage is not needed (a lane's recipe.skip): `next`, `status` and the issue treat it as done, but it is not `done()`,
// so no gate waits on work that never happened.
const isSkipped = (p, k) => p.stages?.[k]?.status === "skipped"
function markSkipped(p, k, why) {
  const rec = { status: "skipped", why, at: now() }
  if (variantMode(p) && PER_VARIANT.includes(k)) for (const v of variantsOf(p)) setV(p, v.id, k, { ...rec })
  else p.stages[k] = rec
}
const masterFile = (p) => {
  const f = p.stages.render?.file
  return f ? resolveIn(p, f) : join(dirOf(p.id), "08-render/masters/master.mp4")
}
const vMaster = (p, v) => {
  const f = vst(p, v, "render")?.file
  return f ? resolveIn(p, f) : join(dirOf(p.id), "08-render", v, "fb-9x16.mp4")
}
const vFiles = (p, v) => {
  const d = join(dirOf(p.id), "08-render", v.id)
  return { mp4: vMaster(p, v.id), poster: join(d, "poster.webp"), vtt: join(d, `${v.lang}.vtt`), web: join(d, "web-720.mp4") }
}
// ---- gh + CDN, with a test stub ----------------------------------------------------------------
// PRODUCE_STUB_DIR=<dir> (tests only): `gh` is never run and nothing is uploaded; every call is appended as a JSON
// line to <dir>/gh.log or <dir>/upload.log. `issue create` answers https://github.com/<repo>/issues/<100+n>;
// `issue view` answers <dir>/issue-view.json when present; station `fill` answers <dir>/station.json when present.
const STUB = process.env.PRODUCE_STUB_DIR || ""
const logStub = (name, o) => { mkdirSync(STUB, { recursive: true }); writeFileSync(join(STUB, name), JSON.stringify(o) + "\n", { flag: "a" }) }
const stubLines = (name) => (existsSync(join(STUB, name)) ? readFileSync(join(STUB, name), "utf8").split("\n").filter(Boolean) : [])
// -> {ok, out, err}; never exits. A machine with no gh gets a clear message, not a stack.
function ghRun(args) {
  if (STUB) {
    logStub("gh.log", args)
    if (args[0] === "issue" && args[1] === "create") return { ok: true, out: `https://github.com/${args[args.indexOf("--repo") + 1]}/issues/${99 + stubLines("gh.log").filter((l) => /"issue","create"/.test(l)).length}`, err: "" }
    if (args[0] === "issue" && args[1] === "view") return { ok: true, out: existsSync(join(STUB, `issue-view-${args[2]}.json`)) ? readFileSync(join(STUB, `issue-view-${args[2]}.json`), "utf8") : existsSync(join(STUB, "issue-view.json")) ? readFileSync(join(STUB, "issue-view.json"), "utf8") : '{"body":"","state":"OPEN","labels":[],"title":""}', err: "" }
    return { ok: true, out: "", err: "" }
  }
  const r = spawnSync("gh", args, { encoding: "utf8" })
  if (r.error?.code === "ENOENT") return { ok: false, out: "", err: "the GitHub CLI (gh) is not installed or not on PATH — install it (brew install gh) and run `gh auth login`" }
  return { ok: r.status === 0, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() }
}
const gh = (args) => {
  const r = ghRun(args)
  if (!r.ok) die(`gh ${args.slice(0, 3).join(" ")} failed: ${r.err}`)
  return r.out
}
// a GitHub failure on a side effect warns and returns null (advance/approve must still succeed)
const ghSoft = (args) => {
  const r = ghRun(args)
  if (!r.ok) { console.error(`produce: warning — gh ${args.slice(0, 3).join(" ")} failed: ${r.err}`); return null }
  return r.out
}
const LABEL_COLORS = { "dept:video": "5319E7", P2: "fbca04", film: "0e8a16", "status:review": "0e8a16" }
const ensureLabels = (repo, names, soft = false) => {
  for (const n of names) ghRun(["label", "create", n, "--repo", repo, "--color", LABEL_COLORS[n] ?? (n.startsWith("for:") ? "5319e7" : "ededed")]) // exists already = fine
}
const parseRef = (r) => {
  const m = /^(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+)(?:#|\/issues\/)(\d+)$/.exec(String(r ?? "").trim())
  return m ? { repo: m[1], n: Number(m[2]), ref: `${m[1]}#${m[2]}` } : null
}
const contentTypeOf = (f) => CONTENT_TYPE[f.split(".").pop().toLowerCase()] ?? "application/octet-stream"
// upload one local file to a CDN key (only reachable from --create paths); returns the public URL
// a brand whose media may not go on the public CDN (brand-kit production.<brand>.cdnClosed); checked before any side effect
function refuseClosedCdn(p) {
  if (loadBrand(p.brand).cdnClosed) die(`refusing: ${p.brand} media stays off the public CDN (cdnClosed in content/media/brand-kit.json). Nothing was uploaded.`)
}
function uploadToCdn(file, key) {
  const film = /^work\/([a-z0-9]+)-/.exec(key)?.[1]
  if (film && BRANDS.has(film)) refuseClosedCdn({ brand: film })
  if (STUB) { logStub("upload.log", { file, key }); return cdnUrl(key) }
  aws(["s3", "cp", file, `s3://${CDN_BUCKET}/${key}`, "--content-type", contentTypeOf(file), "--cache-control", "public, max-age=3600", "--only-show-errors"])
  return cdnUrl(key)
}

// ---- init ------------------------------------------------------------------------------------
function init() {
  const b = opt("brand"), rawCategory = opt("category")
  if (!BRANDS.has(b) || !rawCategory) die("usage: init --brand hogwarts|mkan|kun|databayt|sajiyah --category <cat> --subject <slug> [--lang ar,en] [--title …] [--markets sa,ae,eg,sd] [--slug <slug>]  (category is a film type: produce types)", 2)
  const types = typesDoc()
  const category = types ? (types.aliases?.[rawCategory.toLowerCase()] ?? rawCategory.toLowerCase()) : rawCategory
  if (types) {
    const mine = types.brands?.[b] ?? []
    if (!types.types?.[category] || !mine.includes(category)) die(`${b} has no film type "${rawCategory}". Its types: ${mine.join(", ")} (produce types --brand ${b})`, 2)
  }
  const subject = opt("subject") ?? types?.types?.[category]?.subject?.default
  if (!subject) die("init needs --subject <slug>", 2)
  const series = seriesOfInit(b, category)
  const langs = (opt("lang", "ar,en")).split(",").map((s) => s.trim()).filter(Boolean)
  const identity = opt("identity") ? checkIdentity(opt("identity")) : b
  const markets = opt("markets") ? parseMarkets(opt("markets")) : null
  const pslug = checkSlug(opt("slug") ?? `${slug(category).toLowerCase()}/${slug(subject).toLowerCase()}`)
  const variants = deriveVariants(markets, langs)
  const kit = loadBrand(b) // throws on a draft / unknown brand: renderers never guess
  // ID = full names, lowercase, no date: hogwarts-intro-owners-v001
  const base = `${b}-${slug(category)}-${slug(subject)}`.toLowerCase()
  mkdirSync(HOME, { recursive: true })
  // next free Vnnn for this brand+category+subject, across dates
  const used = readdirSync(HOME).filter((d) => d.toLowerCase().startsWith(base + "-")).map((d) => Number(/-v(\d{3})$/i.exec(d)?.[1] || 0))
  const v = `V${String(Math.max(0, ...used) + 1).padStart(3, "0")}`
  const id = `${base}-${v.toLowerCase()}`
  const dir = dirOf(id)
  if (existsSync(dir)) die(`${id} already exists`)
  for (const f of FOLDERS) mkdirSync(join(dir, f), { recursive: true })
  const owner = spawnSync("git", ["config", "user.name"], { encoding: "utf8" }).stdout.trim() || process.env.USER || "unknown"
  const p = {
    id, brand: b, identity, category: category.toLowerCase(), subject: subject.toLowerCase(), title: opt("title", `${b} ${category} — ${subject}`),
    langs, version: v, status: "draft", createdAt: now(), issue: null, owner, reviewer: null,
    slug: pslug, ...(markets ? { markets } : {}), variants, ...(markets ? { variantStages: {} } : {}),
    stages: {}, assets: [], cost: [], approvals: [], cdn: {}, ...(series ? { series } : {}),
  }
  writeFileSync(join(dir, "01-brief/request.json"), JSON.stringify({ id, brand: b, identity, category, subject, langs, slug: pslug, markets, audience: opt("audience", "TODO"), objective: opt("objective", "TODO"), references: [], requestedAt: now() }, null, 2) + "\n")
  writeJson(join(dir, "04-storyboard/shot-list.json"), { id, scenes: [] })
  writeFileSync(join(dir, "10-publishing/metadata.json"), JSON.stringify({ id, brand: b, cdn: kit.cdn, destination: series ? String(opt("platform") ?? types?.types?.[category]?.defaults?.platform ?? "facebook").toLowerCase() : "facebook", caption: "TODO", hashtags: [] }, null, 2) + "\n")
  p.stages.request = { status: "done", file: "01-brief/request.json", at: now() }
  p.status = "in-production"
  // the lane (the type's catalogue entry): its defaults become plan.picks-level decisions at `lock`, its recipe.skip stages are not needed
  const lane = types?.types?.[category]
  if (lane?.defaults && Object.keys(lane.defaults).length) p.laneDefaults = { ...lane.defaults }
  // the film's own format and dialect (--ratio --platform --dialect) win over the type's lane
  for (const k of ["ratio", "platform"]) if (opt(k)) { const v = checkChoice(k, opt(k)); (p.laneDefaults ??= {})[k] = v; writeJson(join(dir, "01-brief/request.json"), { ...readJson(join(dir, "01-brief/request.json")), [k]: v }) }
  if (opt("dialect")) { p.dialect = checkDialect(opt("dialect")); writeJson(join(dir, "01-brief/request.json"), { ...readJson(join(dir, "01-brief/request.json")), dialect: p.dialect }) }
  const laneSkip = (Array.isArray(lane?.recipe?.skip) ? lane.recipe.skip : []).filter((k) => STAGE_KEYS.includes(k) && k !== "request")
  if (laneSkip.length) p.laneSkip = laneSkip
  for (const k of laneSkip) markSkipped(p, k, `not needed for the ${category} lane`)
  if (kit.cdnClosed && !laneSkip.includes("cdn")) { p.laneSkip = [...laneSkip, "cdn"]; markSkipped(p, "cdn", `${b} media stays off the public CDN`) }
  save(p)
  const ref = opt("from-reference")
  if (ref) fromReferenceSeed(id, ref, true)
  console.log(JSON.stringify({ id, dir, brand: b, identity, cdn: kit.cdn, version: v, langs, slug: pslug, markets, variants: variants.map((x) => x.id), ...(series ? { series } : {}), next: "research (02-research/product-research.md) — then `produce issue " + id + " --create`" }, null, 2))
}

// a ratio / platform must be an option of settings.json (when that file is found)
function checkChoice(k, v) {
  const opts = choiceOf(k)?.options?.map((o) => String(o.value))
  if (opts?.length && !opts.includes(v)) die(`${k} "${v}" is not one of ${opts.join(", ")}`, 2)
  return v
}
const checkDialect = (v) => (/^[a-z][a-z-]*$/.test(v) ? v : die(`dialect "${v}" must be a lowercase name like sudanese, saudi, egyptian, msa, neutral`, 2))

// who did what, when: work orders, stage records that carry `by`, and approvals
function contributors(p) {
  const rows = []
  for (const o of p.orders ?? []) rows.push({ who: o.to, what: `work order ${o.label ?? o.formula} (${o.issue})`, at: o.createdAt })
  for (const [k, st] of Object.entries(p.stages ?? {})) if (st?.by) rows.push({ who: st.by, what: `stage ${k} ${st.status}`, at: st.at })
  for (const [v, ss] of Object.entries(p.variantStages ?? {})) for (const [k, st] of Object.entries(ss)) if (st?.by) rows.push({ who: st.by, what: `stage ${k} ${st.status} [${v}]`, at: st.at })
  for (const a of p.approvals ?? []) rows.push({ who: a.by, what: `approved ${a.gate} ${a.version}`, at: a.at })
  return rows.sort((a, b) => String(a.at).localeCompare(String(b.at)))
}

// `status --json`: everything the Kun app's production strip draws, in one read. Additive: the first keys
// (id … contributors) are the original shape; `stage_list`, `variants`, `next`, `urls`, `paths`, `files` and
// `voice` are for the strip.
function statusJson(p) {
  const vm = variantMode(p)
  const dir = dirOf(p.id)
  const defs = stageDefs()
  const cellOf = (v, k) => (vm ? (vst(p, v, k)?.status ?? "todo") : (p.stages[k]?.status ?? "todo"))
  const stageList = STAGES.map((s) => {
    const per = PER_VARIANT.includes(s.key)
    const st = p.stages[s.key]
    let status = st?.status ?? "todo"
    if (vm && per) {
      const cells = variantsOf(p).map((v) => cellOf(v.id, s.key))
      status = cells.every((c) => c === "skipped") ? "skipped" : cells.every((c) => ["done", "passed", "skipped"].includes(c)) ? "done" : cells.some((c) => c !== "todo") ? "partial" : "todo"
    }
    const d = defs.find((x) => x.key === s.key)
    const sp = d && existsSync(specPath(p.id, d)) ? specPath(p.id, d) : null
    return { key: s.key, n: s.n, file: s.file, per_variant: per, status, done: stageDone(p, s), at: vm && per ? null : st?.at ?? null,
      dir: d?.dir ?? null, spec: sp, spec_url: sp ? refUrl(p.id, `00-plan/${specName(d)}.json`) : null, file_url: d?.file && !String(d.file).startsWith("08-render/") ? refUrl(p.id, d.file) : null, locked: !!p.locks?.[s.key] }
  })
  const shared = STAGES.filter((s) => !(vm && PER_VARIANT.includes(s.key)))
  const nextShared = shared.find((s) => !p.stages[s.key])
  const next = nextShared ? nextShared.key : vm ? (variantsOf(p).some((v) => !vst(p, v.id, "render")) ? "build" : "done") : "done"
  const variants = variantsOf(p).map((v) => ({ id: v.id, market: v.market ?? null, lang: v.lang, dialect: dialectOf(p, v).dialect, stages: Object.fromEntries(PER_VARIANT.map((k) => [k, cellOf(v.id, k)])), verified: p.cdn?.verify?.variants?.[v.id]?.ok === true }))
  const paths = { dir, project: join(dir, "project.json"), request: join(dir, "01-brief/request.json"), script: join(dir, "03-script/script.md"), shot_list: join(dir, "04-storyboard/shot-list.json"), asset_manifest: join(dir, "05-assets/asset-manifest.json"), voiceover_dir: join(dir, "07-audio/voiceover") }
  const files = Object.fromEntries(["script", "shot_list", "asset_manifest"].map((k) => [k, existsSync(paths[k])]))
  return {
    id: p.id, title: p.title, status: p.status, version: p.version, issue: p.issue ?? null, orders: p.orders ?? [],
    stages: Object.fromEntries(STAGES.map((s) => [s.key, stageDone(p, s)])),
    gates: Object.fromEntries(GATE_NAMES.map((g) => [g, gateRec(p, g) ? { by: gateRec(p, g).by, at: gateRec(p, g).at, ...(gateRec(p, g).series ? { series: gateRec(p, g).series } : {}) } : null])),
    series: isSeriesFilm(p) ? { key: seriesKey(p.brand, p.category), template: p.series.template } : null,
    contributors: contributors(p),
    brand: p.brand, identity: p.identity ?? p.brand, format: formatOf(p), dialect: p.dialect ?? null, category: p.category, subject: p.subject, langs: p.langs, markets: p.markets ?? [], focus: p.focus ?? [],
    stage_list: stageList, variants, next, urls: filmUrls(p), verified: p.cdn?.verify?.ok === true, verify: p.cdn?.verify ?? null, paths, files, voice: p.voice ?? {}, music: p.music ?? null,
    locks: p.locks ?? {}, plan: existsSync(planInfo(p).json) ? planInfo(p) : null,
  }
}

// ---- status ----------------------------------------------------------------------------------
function status(id) {
  const p = load(id)
  const vm = variantMode(p)
  if (has("json")) return console.log(JSON.stringify(statusJson(p), null, 2))
  const fm = formatOf(p)
  console.log(`${p.id}  [${p.status}]  ${p.title}\n  brand ${p.brand}  identity ${p.identity ?? p.brand}  version ${p.version}  langs ${p.langs.join(",")}  owner ${p.owner}  issue ${p.issue ?? "—"}`)
  console.log(`  format ${fm.ratio ?? "?"} ${fm.platform ?? "?"} (${fm.source.ratio ?? "-"})${p.dialect ? `  dialect ${p.dialect}` : ""}`)
  if (vm) console.log(`  slug ${slugOf(p)}  markets ${p.markets.join(",")}  variants ${variantList(p)}`)
  let next = null
  for (const s of vm ? STAGES.filter((x) => !PER_VARIANT.includes(x.key)) : STAGES) {
    const st = p.stages[s.key]
    const mark = st ? (st.status === "failed" ? "x" : st.status === "skipped" ? "-" : "v") : " "
    if (!st && !next) next = s
    console.log(`  [${mark}] ${s.n} ${s.key.padEnd(10)} ${st ? `${st.status}  ${st.file ?? st.why ?? ""}  ${st.at}` : `todo  → ${s.file}`}`)
  }
  if (vm) {
    const cell = (v, k) => { const st = vst(p, v, k); return st ? (st.status === "failed" ? "✗" : "✓") : "·" }
    const w = Math.max(8, ...variantsOf(p).map((v) => v.id.length)) + 2
    console.log(`  per-variant stages:`)
    console.log(`  ${"".padEnd(w)}${PER_VARIANT.map((k) => k.padEnd(10)).join("")}`)
    for (const v of variantsOf(p)) console.log(`  ${v.id.padEnd(w)}${PER_VARIANT.map((k) => cell(v.id, k).padEnd(10)).join("")}`)
    if (!next && variantsOf(p).some((v) => !vst(p, v.id, "render"))) next = { n: "08", key: "audio/edit/render per variant (produce build <ID> --variant <v>|--all)" }
    console.log(`  predicted URLs:`)
    const kit = loadBrand(p.brand)
    for (const v of variantsOf(p)) console.log(`    ${v.id.padEnd(w)}${cdnUrl(`${stableBase(p, kit)}/${v.id}/fb-9x16.mp4`)}`)
  }
  const g = (gate) => gateApproval(p, gate)
  const via = (a) => (a.series ? " (series)" : "")
  if (isSeriesFilm(p)) console.log(`  series ${seriesKey(p.brand, p.category)}  template ${p.series.template}  (script and look follow the standing approval; the version gate is this film's own)`)
  console.log(`  gates: look ${g("look") ? `approved by ${g("look").by}${via(g("look"))}` : `NOT signed${seriesWhy(p, "look")}`} · script ${g("script") ? `signed by ${g("script").by}${via(g("script"))}` : `NOT signed${seriesWhy(p, "script")}`} · version ${p.version} ${g("version") ? `approved by ${g("version").by}${g("version").variants ? ` (${Object.keys(g("version").variants).join(",")})` : ""}${g("version").consent ? ` · consent ${g("version").consent}` : ""}` : "NOT approved"} · publish ${g("publish") ? `approved by ${g("publish").by}${via(g("publish"))} (${g("publish").destination})` : `NOT approved${seriesWhy(p, "publish")}`}`)
  if (p.cdn?.verify) console.log(`  cdn: verified ${p.cdn.verify.ok ? "yes" : "NO"} (${p.cdn.verify.at}) — produce ship ${p.id} --verify`)
  const orders = p.orders ?? []
  if (orders.length) console.log(`  work orders: ${orders.map((o) => `${o.issue.split("#").pop()} ${o.label ?? o.formula} → ${o.to}`).join(" · ")}`)
  const who = contributors(p)
  if (who.length) { console.log("  contributors:"); for (const c of who) console.log(`    ${c.who.padEnd(12)} ${c.what}  ${c.at}`) }
  console.log(`  cost: $${p.cost.reduce((a, c) => a + c.usd, 0).toFixed(2)} over ${p.cost.length} item(s)`)
  console.log(next ? `  next: ${next.n} ${next.key}` : "  next: done")
}

// ---- set (identity | slug | markets) ----------------------------------------------------------
function setField(id, field, value) {
  if (["ratio", "platform", "dialect"].includes(field) && value) {
    const p = load(id)
    const v = field === "dialect" ? checkDialect(value) : checkChoice(field, value)
    if (field === "dialect") p.dialect = v
    else (p.laneDefaults ??= {})[field] = v
    save(p)
    const rf = join(dirOf(id), "01-brief/request.json")
    if (existsSync(rf)) writeJson(rf, { ...readJson(rf), [field]: v })
    return console.log(`${id}: ${field} ${v}${field === "dialect" ? " (wins over markets.json)" : " (wins over the type's lane default)"}`)
  }
  if (field === "licence" && value) {
    const p = load(id)
    if (!p.music) die(`${id} has no source track (produce from-reference ${id} <video> --music)`)
    p.music.licence = { text: value, by: actor(), at: now() }
    save(p)
    return console.log(`${id}: licence recorded for ${p.music.file}`)
  }
  if (!["identity", "slug", "markets", "focus", "doc"].includes(field) || !value) die("usage: set <ID> identity <brand-kit key> | ratio 9:16 | platform Facebook | dialect sudanese | slug <slug> | markets sa,ae,eg,sd | focus sd-ar,eg-ar | doc <plan|script|storyboard|look> <url>", 2)
  const p = load(id)
  // focus: the versions to build first; doc: a shared review doc (Claude Docs) for a stage
  if (field === "focus") {
    const ids = new Set(variantsOf(p).map((v) => v.id))
    const f = value.split(",").map((x) => x.trim()).filter(Boolean)
    const bad = f.filter((x) => !ids.has(x))
    if (bad.length) die(`unknown version(s) ${bad.join(", ")} — known: ${[...ids].join(", ")}`, 2)
    p.focus = f
    save(p)
    return console.log(`${id}: focus ${f.join(",")}`)
  }
  if (field === "doc") {
    const url = rest[3]
    if (!["plan", "script", "storyboard", "look"].includes(value) || !/^https:\/\//.test(url || "")) die("usage: set <ID> doc <plan|script|storyboard|look> <https url>", 2)
    p.docs = { ...(p.docs ?? {}), [value]: { url, at: new Date().toISOString() } }
    save(p)
    return console.log(`${id}: doc ${value} ${url}`)
  }
  if (field === "identity") p.identity = checkIdentity(value)
  else if (field === "slug") p.slug = checkSlug(value)
  else {
    p.markets = parseMarkets(value)
    p.variants = deriveVariants(p.markets, p.langs)
    p.variantStages ??= {}
    p.slug ??= slugOf(p)
  }
  save(p)
  const rf = join(dirOf(id), "01-brief/request.json")
  if (existsSync(rf)) writeJson(rf, { ...readJson(rf), [field]: p[field] })
  console.log(`${id}: ${field} ${Array.isArray(p[field]) ? p[field].join(",") : p[field]}${field === "markets" ? `  → variants ${variantList(p)}` : ""}`)
}

// ---- advance ---------------------------------------------------------------------------------
// Record a per-variant stage (used by `advance --variant` and by `build`). Returns the stored record.
function recordVariantStage(p, vid, stage, abs, verdict) {
  let status = "done"
  if (stage === "qa") {
    if (!["pass", "fail"].includes(verdict)) die("qa needs --verdict pass|fail (from the media-qa report)", 2)
    status = verdict === "pass" ? "passed" : "failed"
    if (status === "passed" && !vdone(p, vid, "render")) die(`qa cannot pass before ${vid} is rendered`)
  }
  const rec = { status, file: rel(p, abs), at: now(), by: actor(), ...(stage === "render" ? { sha: sha256(abs) } : {}) }
  setV(p, vid, stage, rec)
  // a re-render invalidates that variant's qa and approval; a re-qa invalidates its approval
  if (stage === "render") { delV(p, vid, "qa"); delV(p, vid, "approval") }
  if (stage === "qa") delV(p, vid, "approval")
  if (p.status === "draft") p.status = "in-production"
  if (stage === "qa" && variantsOf(p).every((v) => vst(p, v.id, "qa")?.status === "passed")) p.status = "in-review"
  return rec
}
// the caption in 10-publishing/metadata.json must be real before a publish is recorded: `init` writes "TODO"
function captionProblem(p, v) {
  const f = join(dirOf(p.id), "10-publishing/metadata.json")
  let m
  try { m = readJson(f) } catch { return `publish needs a caption: 10-publishing/metadata.json is missing or unreadable — write it with a real "caption" (${f})` }
  const cap = m.caption && typeof m.caption === "object" ? (v ? m.caption[v.id] ?? m.caption[v.lang] : Object.values(m.caption).join("")) : m.caption
  const text = String(cap ?? "").trim()
  if (!text || /^todo\b/i.test(text)) return `publish needs a real caption: "caption" in 10-publishing/metadata.json is ${text ? `"${text}"` : "empty"}${v ? ` for ${v.id}` : ""} — write the post text there (and hashtags), then run this again`
  return null
}
function advance(id, stage) {
  const p = load(id)
  if (!STAGE_KEYS.includes(stage)) die(`unknown stage "${stage}" — one of ${STAGE_KEYS.join(" ")}`, 2)
  if (["approval", "cdn"].includes(stage)) die(`stage "${stage}" is set by \`${stage === "approval" ? "approve" : "ship"}\`, never by hand`)
  const perVariant = variantMode(p) && PER_VARIANT.includes(stage)
  if (!perVariant && opt("variant")) die(`--variant only applies to per-variant stages (${PER_VARIANT.join(" ")}) on a project with markets`, 2)
  const targets = perVariant ? selectVariants(p) : [null]
  if (perVariant && has("all")) die("advance takes one --variant at a time (the deliverable differs per variant)", 2)
  if (stage === "publish") {
    const bad = captionProblem(p, perVariant ? selectVariants(p)[0] : null)
    if (bad) die(bad)
  }
  if (stage === "publish" && !gateApproval(p, "publish")) die(publishRefusal(p))
  if (HEAVY.has(stage) && !gateApproval(p, "script") && !has("force")) die(seriesRefusal(p, "script", `"${stage}" waits on the script gate`) ?? `"${stage}" is expensive production: sign the script off first (produce approve <ID> --gate script --version ${p.version} --by <login>), or pass --force`)
  if (stage === "storyboard" && !gateApproval(p, "script") && !has("force")) die(seriesRefusal(p, "script", `"storyboard" needs the signed script`) ?? `"storyboard" needs the signed script (a script change redoes every shot): sign the script off first (produce approve <ID> --gate script --version ${p.version} --by <login>), or pass --force`)
  if (HEAVY.has(stage) && !p.locks?.[stage] && !has("force")) die(`"${stage}" is not locked: lock its spec first (produce lock ${id} ${stage} [--set k=v]…, or produce lock ${id} --all), or pass --force`)
  // a stage whose spec was re-locked after it was done must be redone first: the stages after it wait for it
  const stale = STAGE_KEYS.slice(0, STAGE_KEYS.indexOf(stage)).find((k) => p.locks?.[k]?.changed)
  if (stale && !has("force")) die(`"${stale}" was re-locked after it was done: redo it first (produce advance ${id} ${stale} --file …), or pass --force`)
  const file = opt("file")
  if (!file) die(`advance needs --file <deliverable> (expected ${STAGES.find((s) => s.key === stage).file})`, 2)
  const abs = resolveIn(p, file)
  if (!existsSync(abs)) die(`deliverable not found: ${abs}`)
  if (!statSync(abs).isFile()) die(`deliverable is not a file: ${abs}`)
  if (stage === "script" && !has("force")) {
    const missing = missingCaptures(p, abs)
    if (missing.length) die(`the script cites ${missing.length} capture${missing.length === 1 ? "" : "s"} missing from ${captureBase(p, readFileSync(abs, "utf8"))}:\n  ${missing.join("\n  ")}\nfix the path (or shoot the capture), or pass --force`)
  }
  if (stage === "storyboard") {
    const sl = readJson(abs)
    const errs = [...validate(sl, schemaOf("shot-list")), ...shotListRules(sl), ...trackRules(sl, load(id))]
    if (errs.length) die(`shot list invalid:\n  ${errs.join("\n  ")}`)
  }
  // redoing a stage settles a spec that changed after it was done
  if (p.locks?.[stage]?.changed) delete p.locks[stage].changed
  if (perVariant) {
    const v = targets[0]
    if (stage === "publish" && !vdone(p, v.id, "cdn")) die(`publish: ${v.id} is not on the CDN yet (produce ship <ID> --variant ${v.id})`)
    const rec = recordVariantStage(p, v.id, stage, abs, opt("verdict"))
    save(p)
    console.log(`${id}: ${stage} ${rec.status} [${v.id}] (${rel(p, abs)})`)
    return syncFilm(p, `advance: ${stage} [${v.id}] · ${rel(p, abs)} · sha ${sha256(abs)} · by ${actor()}`)
  }
  let status = "done"
  if (stage === "qa") {
    const v = opt("verdict")
    if (!["pass", "fail"].includes(v)) die("qa needs --verdict pass|fail (from the media-qa report)", 2)
    status = v === "pass" ? "passed" : "failed"
    if (status === "passed" && !done(p, "render")) die("qa cannot pass before the render stage is done")
  }
  p.stages[stage] = { status, file: rel(p, abs), at: now(), by: actor(), ...(stage === "render" ? { sha: sha256(abs) } : {}) }
  if (stage === "qa") p.status = status === "passed" ? "in-review" : "in-production"
  else if (p.status === "draft") p.status = "in-production"
  // a re-render or a re-QA invalidates anything downstream of it
  if (stage === "render") for (const k of ["qa"]) delete p.stages[k]
  save(p)
  console.log(`${id}: ${stage} ${status} (${rel(p, abs)})`)
  syncFilm(p, `advance: ${stage} · ${rel(p, abs)} · sha ${sha256(abs)} · by ${actor()}`)
}

// ---- advance: script capture paths --------------------------------------------------------------
// A script cites real captures as `flow/device/NN-name-ar.png` in backticks on a **CAPTURE** row; later names on the same
// row may be bare file names (`07-father-ar.png`, same folder as the last full path). Captures live under
// ~/media/<repo>/ (the script's own "Base path: `~/media/<repo>/…`" line wins, else the brand's repo). A name that
// follows "not"/"never" is a prohibition, not a reference.
const MEDIA_ROOT = process.env.PRODUCE_MEDIA || join(homedir(), "media")
const CAPTURE_EXT = "(?:png|jpe?g|webp|gif|mp4|mov|webm)"
function captureBase(p, text) {
  const m = /~\/media\/([a-z0-9][a-z0-9_-]*)\//i.exec(text)
  return join(MEDIA_ROOT, m ? m[1] : brandRepo(p))
}
function captureRefs(text) {
  const refs = new Set()
  for (const line of text.split("\n")) {
    if (!/CAPTURE/.test(line)) continue
    let lastDir = null
    for (const m of line.matchAll(/`([^`\n]+)`/g)) {
      const ref = m[1].trim()
      if (/(?:\bnot|\bnever|\bavoid|\bbanned)\W*(?:\w+\W*)?$/i.test(line.slice(Math.max(0, m.index - 25), m.index))) continue
      if (new RegExp(`^(?:[\\w.-]+/)+[\\w.-]+\\.${CAPTURE_EXT}$`, "i").test(ref)) { refs.add(ref); lastDir = ref.slice(0, ref.lastIndexOf("/")) }
      else if (lastDir && new RegExp(`^[\\w.-]+\\.${CAPTURE_EXT}$`, "i").test(ref)) refs.add(`${lastDir}/${ref}`)
    }
  }
  return [...refs]
}
function missingCaptures(p, file) {
  const text = readFileSync(file, "utf8")
  const base = captureBase(p, text)
  return captureRefs(text).filter((r) => !existsSync(join(base, r)))
}

// ---- approve ---------------------------------------------------------------------------------
function approve(id) {
  const p = load(id)
  const gate = opt("gate", "version"), version = opt("version"), by = opt("by")
  if (!["script", "look", "version", "publish"].includes(gate)) die("--gate is script|look|version|publish", 2)
  if (!version || !by) die("usage: approve <ID> --version Vnnn --by <login> [--gate script|look|version|publish] [--variant <v>|--all] [--destination facebook] [--issue databayt/x#n]", 2)
  if (version !== p.version) die(`this project is ${p.version}; approval is for the exact version, got ${version}`)
  const rec = { gate, version, by, at: now(), ...(opt("issue") ? { issue: opt("issue") } : {}) }
  const vm = variantMode(p)
  if (gate === "version") {
    // the version gate is never standing: a series film's own yes needs the stored consent of the person whose property is shown
    if (isSeriesFilm(p)) {
      if (!opt("consent") || opt("consent").startsWith("-")) die(`the version gate of a series film is the owner of the listing's consent: pass --consent <ref>, the stored consent of the person whose property this film shows (${seriesKey(p.brand, p.category)} films are signed one by one)`)
      rec.consent = opt("consent")
    }
    if (vm) {
      const vs = selectVariants(p)
      const notQa = vs.filter((v) => vst(p, v.id, "qa")?.status !== "passed")
      if (notQa.length) die(`refusing to approve: qa has not passed for ${notQa.map((v) => v.id).join(", ")} (produce advance <ID> qa --variant <v> --file … --verdict pass)`)
      const shas = {}
      for (const v of vs) {
        const m = vMaster(p, v.id)
        if (!existsSync(m)) die(`refusing to approve ${v.id}: master not found at ${m}`)
        shas[v.id] = sha256(m)
      }
      rec.variants = { ...(approval(p, "version")?.variants ?? {}), ...shas }
      for (const v of vs) setV(p, v.id, "approval", { status: "done", file: `approval:${version}`, at: rec.at })
      p.reviewer = by
      if (variantsOf(p).every((v) => vdone(p, v.id, "approval"))) p.status = "approved"
    } else {
      if (p.stages.qa?.status !== "passed") die("refusing to approve: the qa stage has not passed (produce advance <ID> qa --file 09-quality/qa-report.md --verdict pass)")
      const m = masterFile(p)
      if (!existsSync(m)) die(`refusing to approve: master not found at ${m}`)
      rec.masterSha = sha256(m)
      p.reviewer = by
      p.stages.approval = { status: "done", file: `approval:${version}`, at: rec.at }
      p.status = "approved"
    }
  } else if (gate === "publish") {
    if (!approval(p, "version")) die("refusing: the exact version is not approved yet")
    if (p.music && !p.music.licence) die(`refusing: the track ${p.music.file} has no licence on record (produce set ${id} licence "<who allowed it, where the yes is>")`)
    if (!loadBrand(p.brand).cdnClosed && !(vm ? variantsOf(p).some((v) => vdone(p, v.id, "cdn")) : done(p, "cdn"))) die("refusing: the master is not on the CDN yet (produce ship <ID>)")
    rec.destination = opt("destination", "facebook")
    if (vm && (opt("variant") || has("all"))) rec.variant = has("all") ? "all" : opt("variant")
    // the destination is the utm source: 10-publishing/metadata.json gets the tags (and the tagged landing URL when it has one)
    writeUtm(p, rec.destination, vm ? selectVariants(p, { optional: true }) : [])
  }
  p.approvals.push(rec)
  save(p)
  console.log(JSON.stringify(rec, null, 2))
  syncFilm(p, `approved: ${gate} · ${version} · by ${by}`)
}

// ---- series: a daily run of films of one type from one template, on a standing approval ---------------------------
// mkan posts 3 to 15 property reels a day from one card template: one signature per reel per gate is impossible. A type that
// declares `gates: "series"` in departments/video/types.json (today: mkan listing) runs on a standing approval: script and look
// are signed once per card template, publish once per destination, in <HOME>/_series/<brand>-<type>.json. The version gate is
// never standing: each film keeps its own, and it needs the consent reference of the owner of the listing.
// A person signs, always: every command here needs --by and nothing fills it in. Nothing is written into a film for a standing
// approval: `gateApproval` answers from the file, with a record that says where it came from.
const seriesKey = (brand, type) => `${brand}-${type}`
const seriesPath = (brand, type) => join(HOME, "_series", `${seriesKey(brand, type)}.json`)
const declaresSeries = (type) => typesDoc()?.types?.[type]?.gates === "series"
const seriesTypeIds = () => Object.entries(typesDoc()?.types ?? {}).filter(([, t]) => t.gates === "series").map(([id]) => id)
const isSeriesFilm = (p) => declaresSeries(p.category) && !!p.series?.template
const TEMPLATE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/
// null when there is no file, or when it cannot be read (a gate then reads as waiting: it fails closed). strict: refuse to go on instead.
function readSeries(brand, type, strict = false) {
  const f = seriesPath(brand, type)
  if (!existsSync(f)) return null
  try {
    const s = readJson(f)
    return { ...s, brand, type, paused: s.paused ?? null, templates: s.templates ?? {}, publish: s.publish ?? {} }
  } catch {
    if (strict) die(`${f} is not valid JSON: fix or remove it before signing again`)
    return null
  }
}
function writeSeries(s) {
  const f = seriesPath(s.brand, s.type)
  mkdirSync(dirname(f), { recursive: true })
  const { brand, type, paused, templates, publish } = s
  writeJson(`${f}.tmp`, { brand, type, paused, templates, publish })
  renameSync(`${f}.tmp`, f)
}
// where this film is published to: what the film's publishing metadata names, else facebook
// (lowercase: `TikTok` and `tiktok` are one destination)
const filmDestination = (p) => { try { const d = readJson(join(dirOf(p.id), "10-publishing/metadata.json")).destination; return typeof d === "string" && d && d !== "TODO" ? d.toLowerCase() : "facebook" } catch { return "facebook" } }
// the standing approval for a gate of a series film, or null: not a series film, the version gate, a paused series, nothing signed,
// or (publish) a film whose own version is not approved: a standing publish never skips the film's own version gate
function standingApproval(p, gate) {
  if (!isSeriesFilm(p) || !["script", "look", "publish"].includes(gate)) return null
  if (gate === "publish" && !approval(p, "version")) return null
  const s = readSeries(p.brand, p.category)
  if (!s || s.paused) return null
  const destination = filmDestination(p)
  const rec = gate === "publish" ? s.publish[destination] : s.templates[p.series.template]?.[gate]
  if (!rec?.by) return null
  return { gate, version: p.version, by: rec.by, at: rec.at, ...(rec.issue ? { issue: rec.issue } : {}), series: seriesKey(p.brand, p.category), ...(gate === "publish" ? { destination } : { template: p.series.template }) }
}
// the one question every caller asks: is this gate approved? The film's own approval wins; a series film may fall back.
const gateApproval = (p, gate, version = p.version) => approval(p, gate, version) ?? (version === p.version ? standingApproval(p, gate) : null)
// why a series film's gate waits on the series, or null (not a series film, signed, or waiting for another reason)
function seriesWait(p, gate) {
  if (!isSeriesFilm(p) || !["script", "look", "publish"].includes(gate) || approval(p, gate)) return null
  if (gate === "publish" && !approval(p, "version")) return null // that film waits on its own version gate first
  const s = readSeries(p.brand, p.category)
  const destination = gate === "publish" ? filmDestination(p) : null
  const base = { key: seriesKey(p.brand, p.category), brand: p.brand, type: p.category, gate, ...(destination ? { destination } : { template: p.series.template }) }
  const where = destination ? `--destination ${destination}` : `--template ${p.series.template}`
  if (s?.paused) return { ...base, paused: s.paused, text: `the ${p.brand} ${p.category} series is paused by ${s.paused.by}`, fix: `series resume ${p.brand} ${p.category} --by <login>` }
  const rec = destination ? s?.publish[destination] : s?.templates[p.series.template]?.[gate]
  if (rec?.by) return null
  return { ...base, paused: null, text: `${gate} not signed for ${destination ? `destination ${destination}` : `template ${p.series.template}`}`, fix: `series sign ${p.brand} ${p.category} --gate ${gate} ${where} --by <login>` }
}
const seriesWhy = (p, gate) => { const w = seriesWait(p, gate); return w ? ` (${w.text})` : "" }
const seriesRefusal = (p, gate, head) => { const w = seriesWait(p, gate); return w ? `${head}: ${w.text}. Fix: produce ${w.fix}, or pass --force` : null }
function publishRefusal(p) {
  const w = seriesWait(p, "publish")
  if (w) return `publish waits: ${w.text}. Fix: produce ${w.fix}`
  if (isSeriesFilm(p) && !approval(p, "version")) return `publish waits: the version of this series film is not approved yet (produce approve ${p.id} --gate version --version ${p.version} --by <login> --consent <ref>)`
  return "publish needs its own approval first: produce approve <ID> --gate publish --version Vnnn --by <login> --destination facebook"
}
// stalled / video-jobs: the films that wait only on a missing standing approval become one row per series, gate and template (or destination)
function groupSeriesRows(rows) {
  const out = [], groups = new Map()
  for (const x of rows) {
    if (!x.series) { out.push(x); continue }
    const w = x.series, k = w.paused ? `${w.key}|paused` : [w.key, w.gate, w.template ?? w.destination].join("|") // a paused series is one row: one fix
    const g = groups.get(k) ?? { w, films: [] }
    groups.set(k, g)
    g.films.push(x)
  }
  for (const { w, films: rowsOfGroup } of groups.values()) {
    const films = w.paused ? [...new Map(rowsOfGroup.map((f) => [f.id, f])).values()] : rowsOfGroup // a film may wait on two gates of a paused series: it counts once
    const oldest = films.reduce((a, b) => (b.hours > a.hours ? b : a))
    const n = films.length
    const gate = w.paused ? [...new Set(rowsOfGroup.map((f) => f.gate))].join("+") : w.gate
    const count = `${n} film${n === 1 ? " waits" : "s wait"}`
    out.push({ id: w.key, series: w.key, brand: w.brand, type: w.type, gate, ...(w.paused ? {} : w.template ? { template: w.template } : { destination: w.destination }), paused: w.paused ? { by: w.paused.by, at: w.paused.at } : null,
      films: n, ids: films.map((f) => f.id), since: oldest.since, hours: oldest.hours, days: oldest.days, issue: null,
      text: w.paused ? `${w.text} (${count})` : `${w.brand} ${w.type} series: ${w.text} (${count})`, fix: w.fix })
  }
  return out
}
// init: a type that declares the mode needs --template <id>; any other type refuses it
function seriesOfInit(brand, category) {
  const t = opt("template")
  if (declaresSeries(category)) {
    if (!t) die(`${brand} ${category} films run as a series on a standing approval: pass --template <id>, the card template the film is built from. Script and look are signed once per template (produce series status ${brand} ${category}), the version gate stays per film.`, 2)
    if (!TEMPLATE_ID.test(t)) die(`template "${t}" must be lowercase a-z, 0-9 and hyphens (card-v4)`, 2)
    return { template: t }
  }
  if (t !== undefined || has("template")) die(`--template only applies to a film type that runs as a series (types.json gates: "series": ${seriesTypeIds().join(", ") || "none today"}); a ${category} film signs every gate itself`, 2)
  return null
}
function seriesTarget(brand, type) {
  if (!brand || !type) die("usage: series <status|sign|pause|resume> <brand> <type> …", 2)
  if (!BRANDS.has(brand)) die(`unknown brand "${brand}": brands are ${[...BRANDS].join(", ")}`)
  const t = typesDoc()
  const id = t?.aliases?.[type?.toLowerCase()] ?? type
  if (!t?.types?.[id] || !(t.brands?.[brand] ?? []).includes(id)) die(`${brand} has no film type "${type}" (produce types --brand ${brand})`)
  if (!declaresSeries(id)) die(`${brand} ${id} films do not run on a standing approval: types.json does not declare gates "series" for ${id} (types that do: ${seriesTypeIds().join(", ") || "none"}). Sign each film with produce approve.`)
  return id
}
// a login is a person's: never empty, never a flag or a placeholder left as it was typed
function byOf() {
  const by = opt("by")
  if (!by || by.startsWith("-") || by.startsWith("<")) die("series signs for a person: pass --by <login>. Nothing fills it in.", 2)
  return by
}
function issueOf() {
  if (!opt("issue")) return {}
  const r = parseRef(opt("issue"))
  return r ? { issue: r.ref } : die(`--issue "${opt("issue")}" must look like databayt/kun#12`, 2)
}
function seriesSign(brand, type) {
  const t = seriesTarget(brand, type)
  const gate = opt("gate")
  if (!gate) die("usage: series sign <brand> <type> --gate script|look --template <id> --by <login>  |  --gate publish --destination <d> --by <login>", 2)
  if (gate === "version") die("the version gate is never standing: every film's version is signed one by one (produce approve <ID> --gate version --version Vnnn --by <login> --consent <ref>)")
  if (!["script", "look", "publish"].includes(gate)) die("--gate is script|look|publish (the version gate is never standing)", 2)
  const by = byOf()
  const template = opt("template"), destination = opt("destination")
  if (gate !== "publish" && !template) die(`the ${gate} gate of a series is signed per card template: pass --template <id>`, 2)
  if (gate === "publish" && !destination) die("the publish gate of a series is signed per destination: pass --destination <d> (facebook, tiktok, …)", 2)
  if (gate !== "publish" && !TEMPLATE_ID.test(template)) die(`template "${template}" must be lowercase a-z, 0-9 and hyphens (card-v4)`, 2)
  const s = readSeries(brand, t, true) ?? { brand, type: t, paused: null, templates: {}, publish: {} }
  const rec = { by, at: now(), ...issueOf() }
  if (gate === "publish") s.publish[destination.toLowerCase()] = rec
  else (s.templates[template] ??= {})[gate] = rec
  writeSeries(s)
  console.log(JSON.stringify({ series: seriesKey(brand, t), gate, ...(gate === "publish" ? { destination: destination.toLowerCase() } : { template }), ...rec }, null, 2))
}
function seriesPause(brand, type, resume) {
  const t = seriesTarget(brand, type)
  const by = byOf()
  const s = readSeries(brand, t, true) ?? { brand, type: t, paused: null, templates: {}, publish: {} }
  if (resume && !s.paused) die(`the ${brand} ${t} series is not paused`)
  s.paused = resume ? null : { by, at: now(), why: opt("why") ?? null }
  writeSeries(s)
  console.log(resume ? `the ${brand} ${t} series runs again (resumed by ${by})` : `the ${brand} ${t} series is paused by ${by}: its films wait on every standing gate until: produce series resume ${brand} ${t} --by <login>`)
}
// every film of a series
function seriesFilms(brand, type) {
  const out = []
  for (const d of existsSync(HOME) ? readdirSync(HOME) : []) {
    if (d.startsWith("_")) continue
    try { const p = readJson(join(HOME, d, "project.json")); if (p.brand === brand && p.category === type && isSeriesFilm(p)) out.push(p) } catch { /* not a film */ }
  }
  return out
}
function seriesReport(brand, type) {
  const s = readSeries(brand, type) ?? { brand, type, paused: null, templates: {}, publish: {} }
  const films = seriesFilms(brand, type)
  const waiting = new Map()
  for (const p of films) for (const g of dueGates(p)) {
    if (!g.series) continue
    const k = `${g.gate}|${g.series.template ?? g.series.destination}`
    const w = waiting.get(k) ?? { gate: g.gate, ...(g.series.template ? { template: g.series.template } : { destination: g.series.destination }), films: 0, ids: [], fix: g.series.fix }
    w.films++; w.ids.push(p.id); waiting.set(k, w)
  }
  const templates = Object.fromEntries([...new Set([...Object.keys(s.templates), ...films.map((p) => p.series.template)])].sort().map((t) => [t, { script: s.templates[t]?.script ?? null, look: s.templates[t]?.look ?? null }]))
  const stuck = [...waiting.values()]
  return { series: seriesKey(brand, type), brand, type, paused: s.paused, templates, publish: s.publish, films: films.length, waiting: stuck, waitingFilms: new Set(stuck.flatMap((w) => w.ids)).size }
}
function seriesStatus(brand, type) {
  const pairs = []
  if (brand || type) pairs.push([brand, seriesTarget(brand, type)])
  else {
    const seen = new Set()
    const add = (b, t) => { if (BRANDS.has(b) && declaresSeries(t) && !seen.has(`${b}|${t}`)) { seen.add(`${b}|${t}`); pairs.push([b, t]) } }
    for (const f of existsSync(join(HOME, "_series")) ? readdirSync(join(HOME, "_series")).sort() : []) {
      const m = /^([a-z]+)-(.+)\.json$/.exec(f)
      if (m) add(m[1], m[2])
    }
    for (const d of existsSync(HOME) ? readdirSync(HOME) : []) {
      if (d.startsWith("_")) continue
      try { const p = readJson(join(HOME, d, "project.json")); if (isSeriesFilm(p)) add(p.brand, p.category) } catch { /* not a film */ }
    }
  }
  const reports = pairs.map(([b, t]) => seriesReport(b, t))
  if (has("json")) return console.log(JSON.stringify(brand ? reports[0] : reports, null, 2))
  if (!reports.length) return console.log(`no series yet. Types that run as one: ${seriesTypeIds().join(", ") || "none"}`)
  const sig = (r) => (r ? `by ${r.by} ${r.at}${r.issue ? ` (${r.issue})` : ""}` : "NOT signed")
  for (const r of reports) {
    console.log(`${r.brand} ${r.type} series  ${r.paused ? `PAUSED by ${r.paused.by} ${r.paused.at}${r.paused.why ? `: ${r.paused.why}` : ""}` : "running"}  (${r.films} film${r.films === 1 ? "" : "s"})`)
    for (const [t, v] of Object.entries(r.templates)) console.log(`  template ${t}\n    script ${sig(v.script)}\n    look   ${sig(v.look)}`)
    for (const [d, v] of Object.entries(r.publish)) console.log(`  publish ${d}  ${sig(v)}`)
    if (!Object.keys(r.publish).length) console.log("  publish  NOT signed for any destination")
    console.log(r.waitingFilms ? `  waiting: ${r.waitingFilms} film${r.waitingFilms === 1 ? "" : "s"} on a missing standing approval` : "  waiting: no film waits on a standing approval")
    for (const w of r.waiting) console.log(`    ${w.gate} ${w.template ? `template ${w.template}` : `destination ${w.destination}`}: ${w.films} film${w.films === 1 ? "" : "s"}  fix: produce ${w.fix}`)
  }
}
function seriesCmd(args) {
  const [sub, brand, type] = args
  if (sub === "status") return seriesStatus(brand, type)
  if (sub === "sign") return seriesSign(brand, type)
  if (sub === "pause") return seriesPause(brand, type, false)
  if (sub === "resume") return seriesPause(brand, type, true)
  die("usage: series <status [<brand> <type>] [--json] | sign <brand> <type> --gate … --by <login> | pause <brand> <type> --by <login> [--why …] | resume <brand> <type> --by <login>>", 2)
}

// ---- lock / plan / mirror ----------------------------------------------------------------------
// A spec is one stage's decisions written to 00-plan/<NN>-<stage>.spec.json; a lock records it in project.json;
// the plan (00-plan/plan.json + plan.md) is all 14 specs in order. One path rule maps a film file to the CDN:
// ~/media/_projects/<film>/<rel>  <->  work/<film>/ref/<rel>  <->  https://cdn.databayt.org/work/<film>/ref/<rel>.
const refKey = (id, relPath) => `work/${id}/ref/${relPath}`
const refUrl = (id, relPath) => cdnUrl(refKey(id, relPath))
const planDir = (id) => join(dirOf(id), "00-plan")
const specName = (d) => `${String(d.n).padStart(2, "0")}-${d.key}.spec`
function videoData(name) {
  for (const base of [KUN_DIR, join(HERE, "..", "..", "..", "..")]) {
    const f = join(base, "departments", "video", name)
    if (!existsSync(f)) continue
    try { return readJson(f) } catch {}
  }
  return null
}
let _warned = false
const stagesDoc = () => videoData("stages.json")
const typesDoc = () => videoData("types.json")
const settingsDoc = () => videoData("settings.json")
// ---- the film's own format and dialect (they win over the type's lane defaults and over markets.json) ----------------
// ratio and platform: 01-brief/request.json (the film's own request) > project.json laneDefaults (the type's, copied at init)
// > the type's live defaults (a film made before the type had them). A film that asks for 9:16 on WhatsApp reads 9:16 everywhere.
const requestOf0 = (p) => { try { return readJson(join(dirOf(p.id), "01-brief/request.json")) } catch { return {} } }
function formatOf(p) {
  const rq = requestOf0(p), lane = p.laneDefaults ?? {}, live = typesDoc()?.types?.[p.category]?.defaults ?? {}
  const pick = (k) => (rq[k] ? [rq[k], "request"] : lane[k] ? [lane[k], "lane"] : live[k] ? [live[k], "type"] : [null, null])
  const [ratio, rs] = pick("ratio"), [platform, ps] = pick("platform")
  return { ratio, platform, source: { ratio: rs, platform: ps } }
}
// every unlocked default of the film: the type's live defaults under the copied lane defaults under the film's own format
const effectiveDefaults = (p) => {
  const f = formatOf(p)
  return { ...(typesDoc()?.types?.[p.category]?.defaults ?? {}), ...(p.laneDefaults ?? {}), ...(f.ratio ? { ratio: f.ratio } : {}), ...(f.platform ? { platform: f.platform } : {}) }
}
// the voice dialect of a variant: the film's own `dialect` first, else markets.json voice.<lang>.dialect
function dialectOf(p, v) {
  if (p.dialect) return { dialect: p.dialect, source: "film" }
  let m = null
  try { m = v?.market ? loadMarkets()[v.market]?.voice?.[v.lang]?.dialect ?? null : null } catch {}
  return { dialect: m, source: m ? "market" : null }
}
// the 14 stage definitions: stages.json when found, else the bare ledger list (no owns, no tools)
function stageDefs() {
  const doc = stagesDoc()
  if (doc?.stages?.length) return doc.stages
  if (!_warned && !settingsDoc()) { _warned = true; console.error("produce: warning — departments/video/stages.json and settings.json not found; locking with empty decisions") }
  return STAGES.map((s) => ({ key: s.key, n: Number(s.n), label: { en: s.key }, dir: s.file.startsWith("(") ? null : s.file.split("/")[0], file: s.file.startsWith("(") ? null : s.file, gate: null, tool: null, lane: null, owns: [], inputs: [] }))
}
const toolsDoc = () => stagesDoc()?.tools ?? {}
const stageLabel = (d) => d.label?.en ?? d.key
const choiceOf = (k) => settingsDoc()?.choices?.[k]
const choiceLabel = (k) => choiceOf(k)?.label?.en ?? k
const optionLabel = (k, v) => choiceOf(k)?.options?.find((o) => String(o.value) === String(v))?.label?.en ?? String(v)
const specPath = (id, d) => join(planDir(id), `${specName(d)}.json`)
const readSpec = (id, d) => { try { return readJson(specPath(id, d)) } catch { return null } }
const allLocked = (p) => stageDefs().every((d) => p.locks?.[d.key])
const planInfo = (p) => ({ json: join(planDir(p.id), "plan.json"), md: join(planDir(p.id), "plan.md"), url: refUrl(p.id, "00-plan/plan.md"), locked_all: allLocked(p) })
const parseSets = () => optAll("set").map((x) => {
  const i = x.indexOf("=")
  if (i < 1) die(`--set takes k=v, got: ${x}`, 2)
  return [x.slice(0, i), x.slice(i + 1)]
})
// 08-render is never mirrored (masters ship to the video tier), so a path under it has no work/ link
const mirrored = (rel) => !String(rel).startsWith("08-render/")
const ioList = (id, paths) => (paths ?? []).map((path) => ({ path, url: mirrored(path) ? refUrl(id, path) : null }))

// decisions: default <- plan.picks <- plan.stages[stage].decisions <- --set <- --spec (the existing spec, when
// re-locking one stage, sits just above the default so earlier answers survive a one-key --set)
function specFor(p, d, sources) {
  const { plan = {}, sets = [], spec = null, prior = null } = sources
  const decisions = {}
  for (const k of d.owns ?? []) if (choiceOf(k)?.default !== undefined) decisions[k] = choiceOf(k).default
  let source = "default"
  // the lane's defaults sit over the settings default and under what a stage already decided and an explicit plan; source stays "default"
  const eff = effectiveDefaults(p)
  for (const k of d.owns ?? []) if (eff[k] !== undefined) decisions[k] = eff[k]
  if (prior?.decisions) Object.assign(decisions, prior.decisions)
  for (const k of d.owns ?? []) if (plan.picks?.[k] !== undefined) { decisions[k] = plan.picks[k]; source = "plan" }
  const ps = plan.stages?.[d.key]
  if (ps) { Object.assign(decisions, ps.decisions ?? {}); source = "plan" }
  for (const [k, v] of sets) if ((d.owns ?? []).includes(k)) { decisions[k] = v; source = "set" }
  if (spec) { Object.assign(decisions, spec.decisions ?? {}); source = "spec" }
  // a plan is written by an agent for all 14 stages at once: a tool id it got wrong must not sink the whole lock,
  // so that stage keeps its own tool; a spec for one stage is explicit and an unknown tool there is an error
  let planTool = ps?.tool
  if (planTool && Object.keys(toolsDoc()).length && !toolsDoc()[planTool]) {
    console.error(`produce: warning — the plan names an unknown tool "${planTool}" for ${d.key}; keeping ${d.tool}`)
    planTool = undefined
  }
  const tool = spec?.tool ?? planTool ?? prior?.tool ?? d.tool
  if (tool && Object.keys(toolsDoc()).length && !toolsDoc()[tool]) die(`unknown tool "${tool}" for ${d.key} — one of ${Object.keys(toolsDoc()).join(", ")}`, 2)
  return {
    film: p.id, stage: d.key, n: d.n, label: stageLabel(d), decisions, tool: tool ?? null, lane: prior?.lane ?? d.lane ?? null,
    inputs: ioList(p.id, d.inputs), outputs: ioList(p.id, d.file ? [d.file] : []), gate: d.gate ?? null,
    notes: spec?.notes ?? ps?.notes ?? prior?.notes ?? "", source,
  }
}
const decisionLines = (s) => Object.entries(s.decisions).map(([k, v]) => `- ${choiceLabel(k)}: ${optionLabel(k, v)}`)
const toolLabel = (t) => (t ? (toolsDoc()[t]?.label ?? t) : "-")
function specMd(p, s) {
  const lines = [`# ${String(s.n).padStart(2, "0")} ${s.label} — ${p.title}`, ""]
  const dl = decisionLines(s)
  lines.push(...(dl.length ? dl : ["_No decisions for this stage._"]), "", `Tool: ${toolLabel(s.tool)}`, "")
  lines.push("Inputs:", ...(s.inputs.length ? s.inputs.map((x) => `- ${x.path}${x.url ? ` — ${x.url}` : ""}`) : ["- (none)"]), "")
  lines.push("Outputs:", ...(s.outputs.length ? s.outputs.map((x) => `- ${x.path}${x.url ? ` — ${x.url}` : ""}`) : ["- (none)"]), "")
  lines.push(`Gate: ${s.gate ?? "none"}`)
  if (s.notes) lines.push("", `Notes: ${s.notes}`)
  lines.push("", `Locked by ${s.by} at ${s.at} (${s.source})`, "")
  return lines.join("\n")
}
const stripVolatile = (s) => { const { by, at, source, ...rest } = s; return JSON.stringify(rest) }
// write one spec (json + md); an unchanged spec keeps its file, its lock and its time, so repeating a lock is a no-op
function writeSpec(p, d, spec, source) {
  const prior = readSpec(p.id, d)
  const body = { ...spec, source, by: actor(), at: now() }
  if (prior && p.locks?.[d.key] && stripVolatile(prior) === stripVolatile(body)) return { changed: false }
  mkdirSync(planDir(p.id), { recursive: true })
  const f = specPath(p.id, d)
  writeFileSync(f, JSON.stringify(body, null, 2) + "\n")
  writeFileSync(join(planDir(p.id), `${specName(d)}.md`), specMd(p, body))
  const sha = sha256Full(f)
  const prev = p.locks?.[d.key]
  const rec = { by: body.by, at: body.at, sha, source }
  const wasDone = stageDone(p, { key: d.key })
  if (wasDone && !prev) rec.backfill = true
  else if (wasDone && prev) { if (prev.backfill) rec.backfill = true; if (prev.sha !== sha) rec.changed = true }
  ;(p.locks ??= {})[d.key] = rec
  return { changed: true }
}
// all 14 steps in order (an unlocked stage shows its defaults), as plan.json + plan.md
function compilePlan(p, input) {
  const inFile = join(planDir(p.id), "plan.input.json")
  const inp = input ?? (existsSync(inFile) ? readJson(inFile) : {})
  const steps = stageDefs().map((d) => {
    const s = readSpec(p.id, d) ?? specFor(p, d, { plan: inp })
    return {
      n: d.n, stage: d.key, label: stageLabel(d), tool: s.tool, tool_label: toolLabel(s.tool), lane: s.lane, decisions: s.decisions,
      inputs: s.inputs, outputs: s.outputs, gate: s.gate, locked: !!p.locks?.[d.key], done: stageDone(p, d),
    }
  })
  const cost = Array.isArray(inp.cost) ? inp.cost : []
  const plan = { film: p.id, version: p.version, compiledAt: now(), locked_all: allLocked(p), steps, cost }
  const info = planInfo(p)
  mkdirSync(planDir(p.id), { recursive: true })
  writeFileSync(info.json, JSON.stringify(plan, null, 2) + "\n")
  const cell = (x) => String(x ?? "-").replace(/\|/g, "\\|")
  const md = [`# Plan — ${p.title} (${p.id} ${p.version})`, "", "| # | Stage | Tool | Lane | Output | Gate | Locked |", "| --- | --- | --- | --- | --- | --- | --- |",
    ...steps.map((s) => `| ${String(s.n).padStart(2, "0")} | ${cell(s.label)} | ${cell(s.tool_label)} | ${cell(s.lane)} | ${s.outputs.length ? s.outputs.map((o) => (o.url ? `[${cell(o.path)}](${o.url})` : cell(o.path))).join(", ") : "-"} | ${cell(s.gate ?? "none")} | ${s.locked ? `locked by ${p.locks[s.stage].by}` : "open"} |`), ""]
  if (cost.length) md.push("## Cost", ...cost.map((c) => `- ${typeof c === "string" ? c : JSON.stringify(c)}`), "")
  writeFileSync(info.md, md.join("\n"))
  return info
}
function lockOut(p, touched, info) {
  const out = { id: p.id, locked: touched, locks: p.locks ?? {}, plan: info }
  if (has("json")) return console.log(JSON.stringify(out, null, 2))
  console.log(`${p.id}: ${touched.join(", ")} — locked ${Object.keys(p.locks ?? {}).length} of ${stageDefs().length}\nplan: ${info.url}`)
}
function lockCmd(id, stage) {
  const p = load(id)
  const defs = stageDefs()
  const all = has("all")
  if (all && stage) die("lock takes either <stage> or --all, not both", 2)
  if (!all && !stage) die("usage: lock <ID> --all [--plan <file>] | lock <ID> <stage> [--set k=v]… [--spec <file>]  [--by <login>] [--no-sync] [--json]", 2)
  const target = all ? defs : defs.filter((d) => d.key === stage)
  if (!target.length) die(`unknown stage "${stage}" — one of ${defs.map((d) => d.key).join(" ")}`, 2)
  const sets = parseSets()
  for (const [k] of sets) {
    const owners = defs.filter((d) => (d.owns ?? []).includes(k))
    if (!owners.length) die(`--set ${k}: no stage owns a choice called "${k}"`, 2)
    if (!all && !owners.some((d) => d.key === stage)) die(`--set ${k}: ${stage} does not own it (owned by ${owners.map((d) => d.key).join(", ")})`, 2)
  }
  let plan = {}, planGiven = false
  if (opt("plan")) {
    try { plan = readJson(resolve(opt("plan"))) } catch (e) { die(`--plan file unreadable: ${e.message}`, 2) }
    planGiven = true
  }
  let spec = null
  if (opt("spec")) {
    if (all) die("--spec is for one stage: lock <ID> <stage> --spec <file>", 2)
    try { spec = readJson(resolve(opt("spec"))) } catch (e) { die(`--spec file unreadable: ${e.message}`, 2) }
    if (spec.stage !== stage) die(`--spec is for stage "${spec.stage}", not "${stage}"`, 2)
  }
  if (planGiven) {
    mkdirSync(planDir(id), { recursive: true })
    writeFileSync(join(planDir(id), "plan.input.json"), JSON.stringify(plan, null, 2) + "\n")
  }
  for (const d of target) {
    // an existing spec always sits just above the defaults, so `lock --all` on a locked film keeps what each
    // stage already decided and only applies what the plan or --set brings
    const s = specFor(p, d, { plan, sets, spec, prior: readSpec(id, d) })
    writeSpec(p, d, s, s.source)
  }
  save(p)
  const info = compilePlan(p, planGiven ? plan : undefined)
  lockOut(p, target.map((d) => d.key), info)
  if (!has("no-sync")) syncFilm(p, null)
}
function unlockCmd(id, stage) {
  const p = load(id)
  if (!stage || !stageDefs().some((d) => d.key === stage)) die(`usage: unlock <ID> <stage> — one of ${stageDefs().map((d) => d.key).join(" ")}`, 2)
  if (p.locks) delete p.locks[stage]
  save(p)
  const info = compilePlan(p)
  lockOut(p, [stage], info)
  if (!has("no-sync")) syncFilm(p, null)
}
function planCmd(id) {
  const p = load(id)
  const info = compilePlan(p)
  if (has("json")) return console.log(JSON.stringify({ id: p.id, locked: Object.keys(p.locks ?? {}), locks: p.locks ?? {}, plan: info }, null, 2))
  process.stdout.write(readFileSync(info.md, "utf8"))
  console.log(`\n${info.url}`)
}

const NO_MIRROR_EXT = new Set(["ttf", "otf", "woff", "woff2"])
const MAX_MIRROR = 50 * 1024 * 1024
function walkFiles(root) {
  const out = []
  const go = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === ".DS_Store") continue
      const f = join(d, e.name)
      if (e.isDirectory()) go(f)
      else if (e.isFile()) out.push(f)
    }
  }
  if (existsSync(root)) go(root)
  return out.sort()
}
function mirrorCmd(id) {
  const p = load(id)
  const defs = stageDefs()
  const only = opt("stage")
  let units // [{ rel dir, stage label }]
  if (only) {
    const d = defs.find((x) => x.key === only)
    if (!d) die(`unknown stage "${only}" — one of ${defs.map((x) => x.key).join(" ")}`, 2)
    if (!d.dir) die(`stage ${only} has no folder to mirror`, 2)
    units = [{ dir: d.dir, stage: only }]
  } else {
    const by = new Map([["00-plan", ["plan"]]])
    for (const d of defs) if (d.dir) by.set(d.dir, [...(by.get(d.dir) ?? []), d.key])
    const dirs = [...by.keys()].filter((x) => ![...by.keys()].some((o) => o !== x && x.startsWith(o + "/")))
    units = dirs.map((x) => ({ dir: x, stage: by.get(x).join(",") }))
  }
  const base = dirOf(id)
  const jobs = [], skipped = []
  for (const u of units) {
    const files = []
    for (const f of walkFiles(join(base, u.dir))) {
      const r = f.slice(base.length + 1)
      if (r === `${u.dir}/index.json`) continue // the index this command writes
      const ext = r.split(".").pop().toLowerCase()
      if (r.startsWith("08-render/")) skipped.push({ path: r, why: "masters belong to the video tier (ship)" })
      else if (NO_MIRROR_EXT.has(ext)) skipped.push({ path: r, why: "fonts are never rehosted" })
      else if (statSync(f).size > MAX_MIRROR) skipped.push({ path: r, why: "over 50 MB" })
      else files.push({ file: f, path: r, key: refKey(id, r), url: refUrl(id, r), bytes: statSync(f).size })
    }
    jobs.push({ ...u, files })
  }
  if (!has("create")) {
    console.log(`DRAFT — nothing uploaded. Add --create to mirror to the CDN.\nfilm: ${id}`)
    for (const j of jobs) { console.log(`\n${j.dir}/ (${j.files.length} file(s))`); for (const x of j.files) console.log(`  ${x.path}\n    => ${x.url}`) }
    if (skipped.length) { console.log("\nskipped:"); for (const s of skipped) console.log(`  ${s.path} — ${s.why}`) }
    return
  }
  const indexes = []
  for (const j of jobs) {
    const entries = []
    for (const x of j.files) { uploadToCdn(x.file, x.key); entries.push({ path: x.path, url: x.url, sha: sha256Full(x.file), bytes: x.bytes }) }
    const idx = join(base, j.dir, "index.json")
    mkdirSync(dirname(idx), { recursive: true })
    writeFileSync(idx, JSON.stringify({ film: id, stage: j.stage, files: entries }, null, 2) + "\n")
    const irel = `${j.dir}/index.json`
    indexes.push({ dir: j.dir, files: entries.length, index: uploadToCdn(idx, refKey(id, irel)) })
  }
  console.log(JSON.stringify({ id, uploaded: jobs.reduce((a, j) => a + j.files.length, 0), indexes, skipped }, null, 2))
}

// ---- cost / issue ----------------------------------------------------------------------------
function cost(id) {
  const p = load(id)
  const item = opt("item"), usd = Number(opt("usd"))
  if (!item || !Number.isFinite(usd)) die("usage: cost <ID> --item <what> --usd <n> [--note …]", 2)
  p.cost.push({ item, usd, note: opt("note", "") })
  save(p)
  console.log(`${id}: +$${usd} ${item} (total $${p.cost.reduce((a, c) => a + c.usd, 0).toFixed(2)})`)
}

// ---- the film issue (tracker) + work orders ------------------------------------------------------
// One film issue per film: the brief, versions, the 14 stages, the gates and a Work orders section.
// A work order is its own issue: one request, one person, one deliverable (formula body from station.mjs fill).
const GATE_NAMES = ["script", "look", "version", "publish"]
const DEFAULT_REPO = "databayt/kun"
const brandRepo = (p) => ({ hogwarts: "hogwarts", mkan: "mkan", databayt: "kun" })[p.brand] ?? p.brand
// The only text a public tracker must never carry: commission or revenue-share terms (COMMISSION, loaded at the top). Prices (the public list price) are fine.
const safeText = (t) => (t && typeof t === "string" && !COMMISSION.test(t) && t !== "TODO" ? t.replace(/\s+/g, " ").trim() : null)
const stageDone = (p, s) => (variantMode(p) && PER_VARIANT.includes(s.key) ? variantsOf(p).every((v) => vdone(p, v.id, s.key) || vst(p, v.id, s.key)?.status === "skipped") : done(p, s.key) || isSkipped(p, s.key))
const gateRec = (p, g) => gateApproval(p, g)
const gateState = (p, g) => {
  const a = gateRec(p, g)
  return a ? `approved by ${a.by}${a.series ? " (series)" : ""}` : `waiting${seriesWhy(p, g)}`
}
function filmUrls(p) {
  try {
    const kit = loadBrand(p.brand)
    if (variantMode(p)) return variantsOf(p).map((v) => ({ id: v.id, url: cdnUrl(`${stableBase(p, kit)}/${v.id}/fb-9x16.mp4`) }))
    return [{ id: p.version, url: cdnUrl(`${cdnBase(p, kit)}/master.mp4`) }]
  } catch { return [] }
}
function requestOf(p) {
  const f = join(dirOf(p.id), "01-brief/request.json")
  try { return readJson(f) } catch { return {} }
}
function briefLines(p) {
  const r = requestOf(p)
  const out = [`${p.brand}${p.identity && p.identity !== p.brand ? ` (on film: ${p.identity})` : ""} · ${p.category} · ${p.subject} · languages ${p.langs.join(", ")} · ${p.version}`]
  const add = (label, v) => { const t = safeText(v); if (t) out.push(`${label}: ${t}`) }
  add("Audience", r.audience)
  add("Objective", r.objective)
  add("Viewing", r.viewing)
  if (r.formats?.length) out.push(`Formats: ${r.formats.join(", ")}`)
  if (r.destinations?.length) out.push(`Destinations: ${r.destinations.join(", ")}`)
  if (p.markets?.length) out.push(`Markets: ${p.markets.join(", ")}`)
  return out
}
// closed work orders: one `gh issue view` per order; a failure warns and falls back to the last known state
function orderStates(p) {
  return Object.fromEntries((p.orders ?? []).map((o) => {
    const r = parseRef(o.issue)
    const v = r && ghSoft(["issue", "view", String(r.n), "--repo", r.repo, "--json", "state"])
    let state = null
    try { state = JSON.parse(v).state } catch {}
    return [o.issue, state ? state === "CLOSED" : !!o.closed]
  }))
}
const rememberClosed = (p, states) => {
  let changed = false
  for (const o of p.orders ?? []) if (states[o.issue] && !o.closed) { o.closed = true; changed = true }
  if (changed) save(p)
}
function issueBody(p, states = orderStates(p)) {
  const box = (s) => `- [${stageDone(p, s) ? "x" : " "}] ${s.n} ${s.key} → \`${s.file}\` · ${stageDone(p, s) && (variantMode(p) && PER_VARIANT.includes(s.key) ? variantsOf(p).every((v) => vst(p, v.id, s.key)?.status === "skipped") : isSkipped(p, s.key)) ? "skipped" : p.locks?.[s.key] ? `locked by ${p.locks[s.key].by}` : "open"}`
  const orders = (p.orders ?? []).map((o) => `- [${states[o.issue] ? "x" : " "}] #${o.issue.split("#").pop()} ${o.label ?? o.formula} — ${o.to}`)
  const urls = filmUrls(p).map((u) => `- ${u.id}: ${u.url}`)
  const repo = (p.issue ?? DEFAULT_REPO).split("#")[0].split("/").pop()
  return `Production **${p.id}** — ${p.title}

## Brief
${briefLines(p).map((l) => `- ${l}`).join("\n")}

Project folder: \`~/media/_projects/${p.id}/\` · driven by \`/produce\` (\`produce.mjs status ${p.id}\`)

## Versions
${urls.length ? urls.join("\n") : "- (no CDN keys yet)"}

## Stages
${STAGES.map(box).join("\n")}

## Gates
${GATE_NAMES.map((g) => `- [${gateRec(p, g) ? "x" : " "}] ${g} — ${gateState(p, g)}`).join("\n")}

Hard rules: real product UI only for product claims; generated property scenes are illustrative; no publish without approve.

## Plan
- ${refUrl(p.id, "00-plan/plan.md")}
- locked: ${Object.keys(p.locks ?? {}).length} of ${STAGES.length}

## Work orders
${orders.length ? orders.join("\n") : "_none yet — `produce order <ID> <formula> --to <login>`_"}

<!-- kun: repos=${repo}; items=skill:produce; film=${p.id} -->`
}
const filmTitle = (p) => `video: ${p.title} (${p.id})`
const FILM_LABELS = ["dept:video", "P2", "film"]

function issue(id) {
  const p = load(id)
  const write = has("create") || has("sync")
  const states = orderStates(p) // read-only; in draft it shows what would be ticked
  const body = issueBody(p, states)
  if (!write) return console.log(`title: ${filmTitle(p)}\nlabels: ${FILM_LABELS.join(", ")}\n${p.issue ? `(existing issue ${p.issue}: --create or --sync would rewrite its body)\n` : "(no issue yet: --create would create it)\n"}\n${body}`)
  if (p.issue) {
    const r = parseRef(p.issue)
    if (!r) die(`project.json issue "${p.issue}" is not repo#n`)
    ensureLabels(r.repo, FILM_LABELS)
    gh(["issue", "edit", String(r.n), "--repo", r.repo, "--title", filmTitle(p), "--body", body, "--add-label", FILM_LABELS.join(",")])
    rememberClosed(p, states)
    return console.log(`https://github.com/${r.repo}/issues/${r.n}  (body rewritten from current state)`)
  }
  if (has("sync")) die(`${id} has no film issue yet — run \`produce issue ${id} --create\` first`)
  const repo = opt("repo", DEFAULT_REPO)
  ensureLabels(repo, FILM_LABELS)
  const url = gh(["issue", "create", "--repo", repo, "--title", filmTitle(p), "--body", body, ...FILM_LABELS.flatMap((l) => ["--label", l])])
  p.issue = `${repo}#${url.split("/").pop()}`
  save(p)
  console.log(url)
}

// Rewrite the film issue body from current state and add one comment. Never throws: a GitHub failure warns.
function syncFilm(p, commentText) {
  if (!p.issue) return
  const r = parseRef(p.issue)
  if (!r) return console.error(`produce: warning — project issue "${p.issue}" is not repo#n; film issue not updated`)
  const states = orderStates(p)
  ghSoft(["issue", "edit", String(r.n), "--repo", r.repo, "--body", issueBody(p, states)])
  try { rememberClosed(p, states) } catch {}
  if (commentText) ghSoft(["issue", "comment", String(r.n), "--repo", r.repo, "--body", commentText])
}

// ---- order ---------------------------------------------------------------------------------------
function stationPath() {
  for (const f of [join(HERE, "..", "..", "..", "scripts", "station.mjs"), join(KUN_DIR, ".claude", "scripts", "station.mjs")]) if (existsSync(f)) return f
  return null
}
function formulaHeader(fid) {
  for (const base of [KUN_DIR, join(HERE, "..", "..", "..", "..")]) {
    const f = join(base, "departments", "video", "formulas", `${fid}.md`)
    if (!existsSync(f)) continue
    const m = /^---\s*\n([\s\S]*?)\n---/.exec(readFileSync(f, "utf8"))
    try { return JSON.parse(m[1]) } catch { return {} }
  }
  return {}
}
const FORMULA_ITEMS = { blender: "skill:blender", filmcraft: "mcp:filmcraft", image: "skill:higgs", capture: "skill:record", voice: "skill:edit", script: "skill:draft", pickup: "skill:produce", review: "skill:produce" }
function itemsFor(fid, header) {
  const needs = [].concat(header.needs ?? []).filter((x) => /^(skill|mcp|agent):/.test(x))
  if (needs.length) return needs
  return [FORMULA_ITEMS[fid.split(".").pop()] ?? "skill:produce"]
}
function fillOrder(p, fid, to) {
  const sets = optAll("set")
  const bad = sets.filter((x) => !x.includes("="))
  if (bad.length) die(`--set takes k=v, got: ${bad.join(", ")}`, 2)
  if (STUB && existsSync(join(STUB, "station.json"))) return readJson(join(STUB, "station.json"))
  const st = stationPath()
  if (!st) die("station.mjs not found (.claude/scripts/station.mjs) — it fills the formula")
  const args = [st, "fill", fid, "--dept", "video", "--repo", brandRepo(p), "--login", actor(), "--project", p.id, "--set", `to=${to}`, ...sets.flatMap((x) => ["--set", x]), "--json"]
  const r = spawnSync("node", args, { encoding: "utf8", maxBuffer: 1 << 26 })
  if (r.status !== 0) die(`station fill failed: ${(r.stderr || r.stdout).slice(-400)}`)
  try { return JSON.parse(r.stdout) } catch { return die(`station fill printed no JSON: ${r.stdout.slice(-300)}`) }
}
function orderCmd(id, fid) {
  const p = load(id)
  const to = opt("to")
  if (!fid || !to) die("usage: order <ID> <formula-id> --to <login> [--set k=v]… [--after ref,ref] [--create]", 2)
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(to)) die(`--to must be a kun login (lowercase letters, digits, hyphens), got "${to}"`, 2)
  const f = fillOrder(p, fid, to)
  if (f.missing?.length) die(`formula ${fid} still needs: ${f.missing.join(", ")} — pass --set <slot>=<value>`)
  if (f.record !== "issue") die(`formula ${fid} is not a work order (record: ${f.record}) — only record=issue formulas become issues`)
  if (!f.prompt) die(`formula ${fid} filled an empty prompt`)
  if (!f.prompt.includes(p.id)) console.error(`produce: warning — the filled prompt does not mention ${p.id}`)
  const header = formulaHeader(fid)
  const label = header.label?.en ?? fid
  const sets = Object.fromEntries(optAll("set").map((x) => [x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)]))
  const piece = ["scene", "piece", "flow", "name", "topic"].map((k) => sets[k]).find(Boolean) ?? Object.entries(sets).find(([k]) => k !== "to")?.[1] ?? fid
  const title = `${label}: ${piece} — ${p.title}`
  const after = (opt("after") ?? "").split(",").map((x) => x.trim()).filter(Boolean)
  const items = (opt("items") ? opt("items").split(",").map((x) => x.trim()).filter(Boolean) : itemsFor(fid, header))
  const weight = header.weight ?? ""
  const block = `<!-- kun: repos=${brandRepo(p)}; items=${items.join(",")}; after=${after.join(",")}; film=${p.id}; formula=${fid}; weight=${weight} -->`
  const body = `${f.prompt.trim()}\n\n${block}`
  const labels = ["dept:video", "P2", `for:${to}`]
  if (Number(header.weight) > 0) labels.push(`rate:${header.weight}`) // the points ledger scores a work order by this
  const uploads = f.uploads ?? []
  if (COMMISSION.test(f.prompt)) { if (has("create")) die("refusing to create: the filled prompt states a commission or revenue share — a work order never carries those; edit the formula or the --set values"); console.error("produce: warning — the filled prompt states a commission or revenue share; --create would refuse") }
  const why = refusePublic({ title, body })
  if (why) { if (has("create")) die(`refusing to create: ${why}`); console.error(`produce: warning — ${why}; --create would refuse`) }
  if (!has("create")) {
    console.log(`DRAFT — nothing created, nothing uploaded.\nfilm issue: ${p.issue ?? "(none yet — run `produce issue " + id + " --create` before --create here)"}\ntitle: ${title}\nlabels: ${labels.join(", ")}\nreferences to upload (${uploads.length}):`)
    for (const u of uploads) console.log(`  ${u.local}${existsSync(u.local) ? "" : "  [ABSENT: would be skipped]"}\n    -> ${u.key}\n    => ${u.url}`)
    return console.log(`\n${body}`)
  }
  if (!p.issue) die(`${id} has no film issue yet — run \`produce issue ${id} --create\` first`)
  const fr = parseRef(p.issue)
  if (!fr) die(`project.json issue "${p.issue}" is not repo#n`)
  for (const u of uploads) {
    if (!existsSync(u.local)) { console.error(`produce: warning — reference ${u.local} is absent; skipped (its link ${u.url} will not resolve)`); continue }
    uploadToCdn(u.local, u.key)
  }
  ensureLabels(fr.repo, labels)
  const url = gh(["issue", "create", "--repo", fr.repo, "--title", title, "--body", body, ...labels.flatMap((l) => ["--label", l])])
  const n = url.split("/").pop()
  ;(p.orders ??= []).push({ issue: `${fr.repo}#${n}`, formula: fid, to, label, createdAt: now(), by: actor() })
  save(p)
  syncFilm(p, `work order #${n} · ${label} · for ${to} · by ${actor()}`)
  console.log(url)
}

// ---- submit --------------------------------------------------------------------------------------
const RECEIPT_MARKER = "<!-- kun:receipt -->" // mirrors src/lib/machine/contract.ts; layout mirrors formatReceipt in tasks.ts
function safeName(name) {
  const base = name.split(/[\\/]/).pop() ?? ""
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, "").replace(/^\.+/, "").replace(/\s+/g, " ").trim()
  return clean && clean !== "." && clean !== ".." ? clean : null
}
function formatReceipt({ login, summary, artifacts, hashes, formula, stage, next }) {
  const bullets = (v) => (v.length ? v.map((x) => `- ${x}`).join("\n") : "- none")
  return [
    RECEIPT_MARKER,
    `### Run receipt — ${login}`,
    "",
    "Driver: claude · Model: produce submit · Duration: 0s",
    ...(formula || stage ? [[formula ? `Formula: ${formula}` : "", stage ? `Stage: ${stage}` : ""].filter(Boolean).join(" · ")] : []),
    "",
    "**Summary**",
    summary,
    "",
    "**Commits**",
    bullets([]),
    "",
    "**Artifacts**",
    bullets(artifacts),
    ...(hashes ? ["", "**Hashes (sha256)**", bullets(artifacts.map((a, i) => `${hashes[i]}  ${a}`))] : []),
    ...(next ? ["", "**Next**", next] : []),
    "",
    "Ready for review (`status:review`). Only the CEO closes.",
  ].join("\n")
}
function submitCmd(ref, files) {
  const r = parseRef(ref)
  if (!r || !files.length) die("usage: submit <databayt/repo#n|issue url> <file>… [--summary \"…\"] [--next \"…\"] [--stage s] [--create]", 2)
  const abs = files.map((f) => resolve(f))
  for (const f of abs) if (!existsSync(f) || !statSync(f).isFile()) die(`not a file: ${f}`)
  const view = ghRun(["issue", "view", String(r.n), "--repo", r.repo, "--json", "title,body,state,labels"])
  if (!view.ok) die(`cannot read ${r.ref}: ${view.err}`)
  let info
  try { info = JSON.parse(view.out) } catch { die(`gh printed no JSON for ${r.ref}`) }
  const kun = /<!--\s*kun:([\s\S]*?)-->/i.exec(info.body ?? "")?.[1] ?? ""
  const field = (k) => new RegExp(`(?:^|;)\\s*${k}=([^;]*)`, "i").exec(kun)?.[1]?.trim() || null
  const film = (field("film") || r.repo.split("/").pop()).replace(/[^a-zA-Z0-9._-]/g, "-")
  const plan = abs.map((f) => {
    const name = safeName(basename(f))
    if (!name) die(`file name is empty after cleaning: ${f}`)
    return { file: f, name, key: `work/${film}/${r.n}/${name}`, url: cdnUrl(`work/${film}/${r.n}/${name}`) }
  })
  const hashes = plan.map((x) => sha256Full(x.file))
  const body = formatReceipt({
    login: actor(), summary: opt("summary") || "Submitted from the command line.", artifacts: plan.map((x) => x.url), hashes,
    formula: field("formula"), stage: opt("stage") || field("stage"), next: opt("next"),
  })
  if (!has("create")) {
    console.log(`DRAFT — nothing uploaded, nothing posted.\nissue: ${r.ref}  (${info.state ?? "?"})\nuploads:`)
    for (const x of plan) console.log(`  ${x.file}\n    -> ${x.key}\n    => ${x.url}`)
    return console.log(`then: comment the receipt below on ${r.ref}, remove label status:in-progress, add status:review\n\n${body}`)
  }
  for (const x of plan) uploadToCdn(x.file, x.key)
  gh(["issue", "comment", String(r.n), "--repo", r.repo, "--body", body])
  ensureLabels(r.repo, ["status:review"])
  ghRun(["issue", "edit", String(r.n), "--repo", r.repo, "--remove-label", "status:in-progress"]) // absent label = fine
  gh(["issue", "edit", String(r.n), "--repo", r.repo, "--add-label", "status:review"])
  console.log(JSON.stringify({ issue: r.ref, uploaded: plan.map((x) => x.url), status: "review" }, null, 2))
}

// ---- CDN tier --------------------------------------------------------------------------------
const cdnBase = (p, kit) => `${kit.cdn}/video/${p.id}`
const stableBase = (p, kit) => `${kit.cdn}/video/${slugOf(p)}` // brand first: <brand>/video/<type>/<subject>; never the dated ID
const archiveBase = (p, kit) => `${stableBase(p, kit)}/_v/${p.version}`
const cdnUrl = (key, sha) => `https://${CDN_HOST}/${key}${sha ? `?v=${sha}` : ""}`
function shipPlan(p, kit) {
  const D = (f) => join(dirOf(p.id), "08-render/delivery", f)
  const base = cdnBase(p, kit)
  const plan = [{ role: "master", file: masterFile(p), key: `${base}/master.mp4`, required: true }]
  for (const [n, name] of [["fb-16x9", "fb-16x9.mp4"], ["fb-9x16", "fb-9x16.mp4"], ["fb-1x1", "fb-1x1.mp4"]]) plan.push({ role: n, file: D(name), key: `${base}/${name}` })
  for (const l of p.langs) plan.push({ role: `vtt-${l}`, file: D(`${l}.vtt`), key: `${base}/${l}.vtt`, required: true })
  plan.push({ role: "poster", file: D("poster.webp"), key: `${base}/poster.webp`, required: true })
  return plan
}
const aws = (args) => {
  try { return sh("aws", args) } catch (e) {
    if (e.code === "ENOENT") die("the AWS CLI (aws) is not installed or not on PATH — it uploads to the CDN. Install it (brew install awscli) and run `aws configure`, or hand the files to a machine with CDN keys (or use Submit in the Kun app)")
    throw e
  }
}
// Cache rules: an archived revision (<slug>/_v/Vnnn/…) is immutable for a year, every object in it; the catalogue and the
// manifests are short; every other stable key is cached an hour at the browser and invalidated when its bytes change.
const IMMUTABLE = "public, max-age=31536000, immutable", STABLE = "public, max-age=3600, s-maxage=31536000", SHORT = "public, max-age=60, s-maxage=60"
const isArchiveKey = (k) => /(^|\/)_v\/V\d+\//.test(k)
const cacheFor = (k) => (isArchiveKey(k) ? IMMUTABLE : /(^|\/)(manifest|index)\.json$/.test(k) ? SHORT : STABLE)
const stubJson = (name) => { try { return JSON.parse(readFileSync(join(STUB, name), "utf8")) } catch { return null } }
// the checksum recorded on a key (null = no such object); the test stub answers from <STUB>/remote.json {key: sha}
function remoteSha(key) {
  if (STUB) return stubJson("remote.json")?.[key] ?? null
  try { return JSON.parse(aws(["s3api", "head-object", "--bucket", CDN_BUCKET, "--key", key, "--output", "json"])).Metadata?.sha ?? "?" } catch { return null }
}
function putObject(file, key, cacheControl = cacheFor(key)) {
  const ext = file.split(".").pop().toLowerCase(), ct = CONTENT_TYPE[ext]
  const sha = sha8(file)
  const had = remoteSha(key)
  if (had !== sha) {
    if (STUB) logStub("upload.log", { file, key, cache: cacheControl, via: "wrapper" })
    else aws(["s3", "cp", file, `s3://${CDN_BUCKET}/${key}`, "--content-type", ct, "--cache-control", cacheControl, "--metadata", `sha=${sha}`, "--only-show-errors"])
  }
  return { sha, overwritten: had !== null && had !== sha }
}
// an mp4 goes through publish.mjs (HEAD-verified, sha-skipping, invalidating, codec-probing; it applies the same cache rule)
function putVideo(file, key, id, extra = []) {
  const ns = key.split("/")[0], k = key.slice(ns.length + 1).replace(/\.mp4$/, "") // ns = <brand>
  if (STUB) {
    logStub("upload.log", { file, key, cache: cacheFor(key), via: "publish.mjs" })
    return
  }
  const r = spawnSync("node", [PUBLISH, "--ns", ns, "--key", k, "--id", id, ...extra, file], { encoding: "utf8" })
  if (r.status !== 0) die(`publish.mjs failed for ${key}: ${(r.stderr || "").slice(-600)}`)
}
function invalidate(paths) {
  if (!paths.length) return
  if (STUB) return logStub("upload.log", { invalidate: paths })
  const dist = aws(["cloudfront", "list-distributions", "--query", `DistributionList.Items[?contains(Aliases.Items, '${CDN_HOST}')].Id | [0]`, "--output", "text"]).trim()
  if (!dist || dist === "None") throw new Error(`no CloudFront distribution aliased ${CDN_HOST}`)
  aws(["cloudfront", "create-invalidation", "--distribution-id", dist, "--paths", ...paths, "--output", "text", "--query", "Invalidation.Id"])
}
// An approved revision is never rewritten: an archive key that already holds other bytes stops the ship before anything uploads.
const archiveConflicts = (plan) => plan.filter((x) => x.tier === "archive" && existsSync(x.file)).flatMap((x) => {
  const had = remoteSha(x.key), sha = sha8(x.file)
  return had !== null && had !== sha ? [{ key: x.key, remote: had, local: sha }] : []
})

// ---- the web rendition: one 720 px MP4 beside the master, made from the approved master at ship time ----------------
const WEB_NAME = "web-720.mp4"
// H.264, yuv420p, faststart, 720 px on the short side (never upscaled, even sides), AAC
function webRenditionArgs({ src, out, width, height }) {
  const even = (n) => Math.max(2, Math.floor(n / 2) * 2)
  const vf = width && height ? (width < height ? `scale=${even(Math.min(720, width))}:-2` : `scale=-2:${even(Math.min(720, height))}`) : "scale='if(lt(iw,ih),min(720,iw),-2)':'if(lt(iw,ih),-2,min(720,ih))'"
  return ["-y", "-i", src, "-vf", vf, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "medium", "-crf", "23", "-movflags", "+faststart", "-c:a", "aac", "-b:a", "128k", out]
}
function makeWebRendition(src, out, { dry = false } = {}) {
  let dims = {}
  try { const v = probe(src).video; dims = { width: v.width, height: v.height } } catch {}
  const args = webRenditionArgs({ src, out, ...dims })
  if (dry) return { out, ffmpeg: ["ffmpeg", ...args], encoded: false, reused: false }
  if (existsSync(out) && statSync(out).size > 0 && statSync(out).mtimeMs >= statSync(src).mtimeMs) return { out, ffmpeg: ["ffmpeg", ...args], encoded: false, reused: true }
  const r = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", ...args], { encoding: "utf8" })
  if (r.status !== 0) die(`the web rendition failed (ffmpeg): ${(r.stderr || r.error?.message || "").slice(-400)}\n  ship without it with --no-web`)
  return { out, ffmpeg: ["ffmpeg", ...args], encoded: true, reused: false }
}
const durationOf = (f) => { try { return Math.round(probe(f).duration * 10) / 10 } catch { return null } }

// ---- UTM: the landing URL a post links to carries where it came from -------------------------------------------------
const utmFor = (p, destination, variantId) => ({ source: destination, medium: "video", campaign: `${p.id}-${variantId ?? p.langs.join("-")}` })
function tagUrl(url, utm) {
  let u
  try { u = new URL(url) } catch { die(`not a URL: ${url}`, 2) }
  u.searchParams.set("utm_source", utm.source)
  u.searchParams.set("utm_medium", utm.medium)
  u.searchParams.set("utm_campaign", utm.campaign)
  return u.toString()
}
const landingOf = (m, v) => {
  const l = m.landing ?? m.landingUrl ?? m.landing_url
  return l && typeof l === "object" ? (v ? l[v.id] ?? l[v.lang] : Object.values(l)[0]) : l
}
// written when the publish gate records its destination; the caption and the rest of the file stay as they are
function writeUtm(p, destination, vs) {
  const f = join(dirOf(p.id), "10-publishing/metadata.json")
  let m
  try { m = readJson(f) } catch { return null }
  const list = vs.length ? vs : [null]
  const byV = Object.fromEntries(list.map((v) => [v?.id ?? "film", utmFor(p, destination, v?.id)]))
  m.destination = destination
  m.utm = byV[list[0]?.id ?? "film"]
  if (list.length > 1) m.utmByVersion = byV
  const land = landingOf(m, list[0])
  if (land) {
    m.taggedUrl = tagUrl(land, m.utm)
    if (list.length > 1) m.taggedUrlByVersion = Object.fromEntries(list.map((v) => [v.id, landingOf(m, v) ? tagUrl(landingOf(m, v), byV[v.id]) : null]))
  }
  writeJson(f, m)
  return m.utm
}
function utmCmd(id) {
  const p = load(id)
  const url = opt("url")
  if (!url) die("usage: utm <ID> --variant <v> --url <landing> [--destination <d>]", 2)
  const v = variantMode(p) ? selectVariants(p)[0] : null
  const destination = opt("destination") ?? approval(p, "publish")?.destination ?? (() => { try { return readJson(join(dirOf(p.id), "10-publishing/metadata.json")).destination } catch { return null } })() ?? "facebook"
  const utm = utmFor(p, destination, v?.id)
  const tagged = tagUrl(url, utm)
  console.log(has("json") ? JSON.stringify({ id: p.id, variant: v?.id ?? null, utm, url: tagged }, null, 2) : tagged)
}

// ---- verify: what a viewer would fetch, checked after the upload (and on its own) ----------------------------------------
const mainType = (t) => String(t ?? "").split(";")[0].trim().toLowerCase()
// one catalogue (video/index.json) lists the film, and the version when one is asked about
function catalogueLists(index, filmId, variantId) {
  const e = (index?.videos ?? []).find((x) => x.id === filmId)
  if (!e) return { ok: false, why: `video/index.json does not list ${filmId}` }
  if (variantId && !(e.versions ?? []).some((x) => x.variant === variantId)) return { ok: false, why: `video/index.json lists ${filmId} but not its version ${variantId}` }
  return { ok: true, why: null }
}
// the answer for one item: HEAD for media, GET for the json documents. The test stub answers from <STUB>/verify.json:
// {"mirror": true} serves every item as the local file would be, {"overrides": {url: {...}}} changes single answers;
// without the file everything answers 404 (nothing is on the CDN).
function fetchRemote(item) {
  if (STUB) {
    const m = stubJson("verify.json")
    if (!m) return { status: 404 }
    const mirror = m.mirror ? (item.doc ? { status: 200, type: "application/json", json: item.docFile && existsSync(item.docFile) ? readJson(item.docFile) : null, size: item.size } : { status: 200, type: item.type, size: item.size, cache: item.cache }) : { status: 404 }
    return { ...mirror, ...(m.overrides?.[item.url] ?? {}) }
  }
  if (item.doc) {
    const r = spawnSync("curl", ["-sSL", "--max-time", "20", "-w", "\n%{http_code}\n%{content_type}", item.url], { encoding: "utf8" })
    if (r.status !== 0) return { status: 0, error: (r.stderr || "").trim().slice(0, 160) }
    const lines = r.stdout.split("\n"), type = lines.pop(), status = Number(lines.pop())
    const body = lines.join("\n")
    let json = null
    try { json = JSON.parse(body) } catch {}
    return { status, type, size: Buffer.byteLength(body), json }
  }
  const r = spawnSync("curl", ["-sSIL", "--max-time", "20", item.url], { encoding: "utf8" })
  if (r.status !== 0) return { status: 0, error: (r.stderr || "").trim().slice(0, 160) }
  const block = r.stdout.split(/\r?\n\r?\n/).filter((b) => /^HTTP\//.test(b)).at(-1) ?? ""
  const h = (n) => new RegExp(`^${n}:\\s*(.+)$`, "im").exec(block)?.[1]?.trim()
  return { status: Number(/^HTTP\/\S+ (\d+)/.exec(block)?.[1] ?? 0), type: h("content-type"), size: h("content-length") != null ? Number(h("content-length")) : null, cache: h("cache-control") }
}
const checkItem = (item, fetcher = fetchRemote) => checkRaw(item, fetcher).row
function checkRaw(item, fetcher = fetchRemote) {
  const r = fetcher(item)
  const why = []
  if (r.status !== 200) why.push(r.status ? `HTTP ${r.status}` : `no answer${r.error ? ` (${r.error})` : ""}`)
  else {
    if (item.type && mainType(r.type) !== mainType(item.type)) why.push(`content-type ${r.type ?? "none"}, want ${item.type}`)
    if (item.size != null && r.size != null && r.size !== item.size) why.push(`size ${r.size}, local file is ${item.size}`)
    if (item.cache === IMMUTABLE && !/immutable/i.test(r.cache ?? "")) why.push(`cache-control "${r.cache ?? "none"}", an archived object must be immutable`)
    if (item.verifyJson) { const j = item.verifyJson(r.json); if (!j.ok) why.push(j.why) }
  }
  return { r, row: { what: item.what, url: item.url, status: r.status ?? 0, type: r.type ?? null, size: r.size ?? null, expectedSize: item.size ?? null, ok: why.length === 0, why: why.join("; ") || null } }
}
const localItem = (what, file, key, extra = {}) => ({ what, url: cdnUrl(key), file, type: contentTypeOf(key), size: existsSync(file) ? statSync(file).size : null, ...extra })
// every file a viewer of one version would fetch, plus the manifest; the catalogue is checked once per film
function verifyItems(p, kit, v) {
  const mPath = join(dirOf(p.id), "10-publishing", "manifest.json")
  const mKey = variantMode(p) ? `${stableBase(p, kit)}/manifest.json` : `${cdnBase(p, kit)}/manifest.json`
  const items = []
  if (v) {
    const f = vFiles(p, v), b = `${stableBase(p, kit)}/${v.id}`
    items.push(localItem("master", f.mp4, `${b}/fb-9x16.mp4`), localItem("poster", f.poster, `${b}/poster.webp`), localItem("captions", f.vtt, `${b}/${v.lang}.vtt`))
    if (p.cdn?.variants?.[v.id]?.urls?.web || existsSync(f.web)) items.push(localItem("web-720", f.web, `${b}/${WEB_NAME}`))
    items.push(localItem("archive master", f.mp4, `${archiveBase(p, kit)}/${v.id}/fb-9x16.mp4`, { cache: IMMUTABLE }))
  } else {
    for (const x of shipPlan(p, kit)) if (existsSync(x.file)) items.push(localItem(x.role, x.file, x.key))
  }
  items.push(localItem("manifest", mPath, mKey, { doc: true, docFile: mPath }))
  return items
}
function verifyShip(p, kit, vs, { fetcher } = {}) {
  const at = now()
  const prior = p.cdn?.verify?.variants ?? {}
  const variants = { ...prior }
  const index = { url: cdnUrl("video/index.json"), what: "catalogue", doc: true, type: "application/json", docFile: join(HOME, "_index", "video-index.json") }
  let indexJson, indexRes
  for (const v of vs.length ? vs : [null]) {
    const key = v?.id ?? "film"
    const rows = verifyItems(p, kit, v).map((it) => checkItem(it, fetcher))
    if (!indexRes) { const c = checkRaw({ ...index }, fetcher); indexRes = c.row; indexJson = c.r.json }
    const lists = indexRes.status === 200 ? catalogueLists(indexJson, p.id, v?.id ?? null) : { ok: false, why: `video/index.json answered ${indexRes.status || "nothing"}` }
    rows.push({ what: "catalogue lists the film", url: index.url, status: indexRes.status, type: indexRes.type, size: indexRes.size, expectedSize: null, ok: lists.ok, why: lists.why })
    variants[key] = { at, ok: rows.every((r) => r.ok), files: rows }
  }
  const ok = Object.values(variants).every((x) => x.ok)
  p.cdn = { ...(p.cdn ?? {}), verify: { at, ok, variants } }
  return { ok, at, variants: Object.fromEntries((vs.length ? vs : [null]).map((v) => [v?.id ?? "film", variants[v?.id ?? "film"]])) }
}
// Right after an upload the stable keys were just invalidated, so an edge may still answer with the old bytes.
// Failures that are all "answered 200, wrong content" are retried for about a minute before they count.
function verifyAfterShip(p, kit, vs) {
  let res = verifyShip(p, kit, vs)
  const stale = (r) => Object.values(r.variants).flatMap((x) => x.files).filter((f) => !f.ok).every((f) => f.status === 200)
  for (let i = 0; !res.ok && !STUB && i < 4 && stale(res); i++) {
    spawnSync("sleep", ["20"])
    res = verifyShip(p, kit, vs)
  }
  return res
}
const verifyFailures = (res) => Object.entries(res.variants).flatMap(([k, x]) => x.files.filter((f) => !f.ok).map((f) => `  ${k} ${f.what}: ${f.why} (${f.url})`))
function verifyCmd(p) {
  const kit = loadBrand(p.brand)
  const vs = variantMode(p) ? selectVariants(p) : []
  const res = verifyShip(p, kit, vs)
  save(p)
  console.log(JSON.stringify({ id: p.id, verify: true, ok: res.ok, at: res.at, versions: res.variants }, null, 2))
  if (!res.ok) die(`verify failed — ${verifyFailures(res).length} check(s):\n${verifyFailures(res).join("\n")}`)
}

// The video index: product, feature/subject, version, approved, current, urls — what the docs site and the chatbot read.
function buildIndex({ approvedOnly = false } = {}) {
  const projects = existsSync(HOME)
    ? readdirSync(HOME).filter((d) => !d.startsWith("_") && existsSync(join(HOME, d, "project.json"))).map((d) => readJson(join(HOME, d, "project.json")))
    : []
  const key = (p) => `${p.brand}/${p.category}/${p.subject}`
  const newestApproved = {}
  for (const p of projects) if (approval(p, "version") && (!newestApproved[key(p)] || p.version > newestApproved[key(p)])) newestApproved[key(p)] = p.version
  const videos = projects.map((p) => indexEntry(p, newestApproved[key(p)])).filter((v) => !approvedOnly || v.approved).sort((a, b) => a.id.localeCompare(b.id))
  return { generated: now(), count: videos.length, videos }
}
// `version` is the revision (Vnnn), as ever; `versions` lists each shipped version (market + language) with every file a viewer needs
function indexEntry(p, newest) {
  const ap = approval(p, "version")
  const c = p.cdn || {}
  return {
    id: p.id, product: p.brand, category: p.category, feature: p.subject, title: p.title, version: p.version,
    langs: p.langs, approved: !!ap, approvedBy: ap?.by ?? null, approvedAt: ap?.at ?? null,
    current: !!ap && newest === p.version,
    published: !!gateApproval(p, "publish"),
    urls: c.urls ?? null,
    versions: Object.values(c.variants ?? {}).map((r) => ({
      variant: r.variant, market: r.market ?? null, lang: r.lang, revision: r.version,
      master: r.urls?.mp4 ?? null, poster: r.urls?.poster ?? null, captions: r.urls?.vtt ?? null, web: r.urls?.web ?? null, archive: r.urls?.archive ?? null,
      durationSec: r.durationSec ?? null,
    })),
  }
}
function index() {
  const out = opt("out", join(HOME, "_index", "video-index.json"))
  mkdirSync(dirname(out), { recursive: true })
  const idx = buildIndex()
  writeJson(out, idx)
  console.log(`${out}  (${idx.count} video(s), ${idx.videos.filter((v) => v.approved).length} approved)`)
}

function ship(id) {
  const p = load(id)
  if (has("verify")) return verifyCmd(p)
  refuseClosedCdn(p)
  if (variantMode(p)) return shipVariants(p)
  if (opt("variant") || has("all")) die("--variant/--all need a project with markets (produce set <ID> markets …)", 2)
  const dry = has("dry-run")
  const kit = loadBrand(p.brand)
  const ap = approval(p, "version")
  if (!ap) die(`refusing to ship ${id}: ${p.version} has no exact-version approval (produce approve <ID> --version ${p.version} --by <login>). Nothing was uploaded.`)
  if (p.stages.qa?.status !== "passed") die("refusing to ship: qa has not passed")
  const m = masterFile(p)
  if (!existsSync(m)) die(`refusing to ship: master not found at ${m}`)
  if (ap.masterSha && sha256(m) !== ap.masterSha) die("refusing to ship: the master changed after it was approved — re-render, re-QA, re-approve")
  const plan = shipPlan(p, kit)
  const missing = plan.filter((x) => x.required && !existsSync(x.file))
  if (missing.length && !dry) die(`refusing to ship, missing required files:\n  ${missing.map((x) => x.file).join("\n  ")}`)
  const report = []
  let verified = null
  const urls = { base: `https://${CDN_HOST}/${cdnBase(p, kit)}/`, vtt: {} }
  for (const x of plan) {
    if (!existsSync(x.file)) { report.push({ ...x, status: x.required ? "MISSING (would refuse)" : "absent, skipped" }); continue }
    const sha = sha8(x.file)
    const url = cdnUrl(x.key, sha)
    if (x.file.endsWith(".mp4")) {
      // videos go through publish.mjs (verify HEAD, sha skip, CloudFront invalidation, codec probing); no product manifest is written
      if (dry) { const ns = x.key.split("/")[0], k = x.key.slice(ns.length + 1).replace(/\.mp4$/, ""); const r = spawnSync("node", [PUBLISH, "--ns", ns, "--key", k, "--id", p.id, "--dry-run", x.file], { encoding: "utf8" }); if (r.status !== 0) die(`publish.mjs failed for ${x.key}: ${r.stderr.slice(-600)}`) }
      else putVideo(x.file, x.key, p.id)
      report.push({ role: x.role, key: x.key, url, via: "publish.mjs", dry })
    } else {
      const put = dry ? { overwritten: false } : putObject(x.file, x.key)
      if (put.overwritten) invalidate([`/${x.key}`])
      report.push({ role: x.role, key: x.key, url, via: "wrapper", dry })
    }
    if (x.role === "master") urls.master = url
    else if (x.role === "poster") urls.poster = url
    else if (x.role.startsWith("vtt-")) urls.vtt[x.role.slice(4)] = url
    else urls[x.role] = url
  }
  const manifest = {
    id: p.id, product: p.brand, category: p.category, feature: p.subject, title: p.title, version: p.version, langs: p.langs,
    approved: { by: ap.by, at: ap.at, masterSha: ap.masterSha ?? null, issue: ap.issue ?? null },
    files: report.filter((r) => r.url).map((r) => ({ role: r.role, key: r.key, url: r.url })),
    illustrativeScenes: illustrativeScenes(p), cost: p.cost,
    generated: now(),
  }
  const mPath = join(dirOf(p.id), "10-publishing", "manifest.json")
  const idxKey = "video/index.json"
  const mKey = `${cdnBase(p, kit)}/manifest.json`
  urls.manifest = cdnUrl(mKey)
  if (!dry) {
    p.cdn = { urls, shippedAt: now(), keys: report.map((r) => r.key) }
    writeJson(mPath, manifest)
    putObject(mPath, mKey)
    invalidate([`/${mKey}`])
    save(p) // the catalogue below is built from the saved ledgers
    const idxFile = join(HOME, "_index", "video-index.json")
    mkdirSync(dirname(idxFile), { recursive: true })
    writeJson(idxFile, buildIndex({ approvedOnly: true }))
    putObject(idxFile, idxKey)
    invalidate([`/${idxKey}`])
    // verify what a viewer would fetch; only a pass makes the stage done
    verified = verifyAfterShip(p, kit, [])
    if (verified.ok) { p.stages.cdn = { status: "done", file: `cdn:${cdnBase(p, kit)}`, at: now() }; p.status = "shipped" }
    else p.stages.cdn = { status: "failed", file: `cdn:${cdnBase(p, kit)}`, at: now(), why: "verify failed" }
    save(p)
  }
  console.log(JSON.stringify({ id, dry, approvedBy: ap.by, uploads: report, manifestKey: mKey, indexKey: idxKey, manifestPreview: manifest, indexPreview: buildIndexPreview(p, urls), ...(verified ? { verified: verified.ok, verify: verified.variants } : {}) }, null, 2))
  if (verified && !verified.ok) die(`shipped, but verify failed — the cdn stage is not done:\n${verifyFailures(verified).join("\n")}\n  fix it, then: produce ship ${id} --verify`)
}
function illustrativeScenes(p) {
  const f = join(dirOf(p.id), "04-storyboard/shot-list.json")
  return existsSync(f) ? (readJson(f).scenes ?? []).filter((s) => s.illustrative).map((s) => s.id) : []
}
function buildIndexPreview(p, urls) {
  const idx = buildIndex({ approvedOnly: true })
  return { count: idx.count, entry: idx.videos.find((v) => v.id === p.id) ? { ...idx.videos.find((v) => v.id === p.id), urls } : null }
}

// ---- variant mode: url / ship / build ----------------------------------------------------------
function variantUrls(p, kit, v) {
  const names = { mp4: "fb-9x16.mp4", poster: "poster.webp", vtt: `${v.lang}.vtt`, web: WEB_NAME }
  const stable = {}, archive = {}
  for (const [k, n] of Object.entries(names)) {
    stable[k] = cdnUrl(`${stableBase(p, kit)}/${v.id}/${n}`)
    archive[k] = cdnUrl(`${archiveBase(p, kit)}/${v.id}/${n}`)
  }
  return { stable, archive }
}
function urlCmd(id) {
  const p = load(id)
  if (has("path")) {
    const r = opt("path", "")
    if (!r || isAbsolute(r) || r.startsWith("~") || r.split("/").includes("..")) die(`--path must be relative to the film folder, with no ".." (got "${r}")`, 2)
    return console.log(refUrl(p.id, r))
  }
  const kit = loadBrand(p.brand)
  const vs = selectVariants(p, { optional: true })
  for (const v of vs) {
    const u = variantUrls(p, kit, v)
    console.log(`${v.id}${v.market ? `  (${v.market}, ${v.lang})` : ""}\n  video    ${u.stable.mp4}\n  poster   ${u.stable.poster}\n  captions ${u.stable.vtt}\n  web      ${u.stable.web}\n  archive  ${u.archive.mp4}   (${p.version}, immutable)`)
  }
  console.log(`manifest ${cdnUrl(`${stableBase(p, kit)}/manifest.json`)}`)
}

function shipVariants(p) {
  const dry = has("dry-run"), web = !has("no-web")
  const kit = loadBrand(p.brand)
  const vs = selectVariants(p)
  const ap = approval(p, "version")
  if (!ap) die(`refusing to ship ${p.id}: ${p.version} has no exact-version approval (produce approve <ID> --version ${p.version} --by <login> --variant <v>|--all). Nothing was uploaded.`)
  const slugV = slugOf(p)
  // the slug belongs to one film: another brand+slug owner with a different category/subject blocks this ship
  for (const d of existsSync(HOME) ? readdirSync(HOME) : []) {
    if (d === p.id || !existsSync(join(HOME, d, "project.json"))) continue
    const o = readJson(join(HOME, d, "project.json"))
    if (o.brand === p.brand && slugOf(o) === slugV && (o.category !== p.category || o.subject !== p.subject) && (o.markets?.length || o.cdn?.slug === slugV))
      die(`refusing to ship: slug "${slugV}" on ${p.brand} is owned by ${o.id} (${o.category}/${o.subject}) — pick another with \`set ${p.id} slug <slug>\``)
  }
  const jobs = []
  for (const v of vs) {
    if (!ap.variants?.[v.id]) die(`refusing to ship ${v.id}: it is not in the version approval (produce approve <ID> --version ${p.version} --by <login> --variant ${v.id}). Nothing was uploaded.`)
    if (vst(p, v.id, "qa")?.status !== "passed") die(`refusing to ship ${v.id}: qa has not passed`)
    const f = vFiles(p, v)
    if (!existsSync(f.mp4)) die(`refusing to ship ${v.id}: master not found at ${f.mp4}`)
    if (sha256(f.mp4) !== ap.variants[v.id]) die(`refusing to ship ${v.id}: the master changed after it was approved — re-render, re-QA, re-approve`)
    const missing = [f.vtt, f.poster].filter((x) => !existsSync(x))
    if (missing.length && !dry) die(`refusing to ship ${v.id}, missing required files:\n  ${missing.join("\n  ")}`)
    jobs.push({ v, f, files: [["fb-9x16.mp4", f.mp4], ["poster.webp", f.poster], [`${v.lang}.vtt`, f.vtt], ...(web ? [[WEB_NAME, f.web]] : [])] })
  }
  // the web rendition: made from the approved master here, before anything uploads (a dry run only plans it)
  const webInfo = {}
  if (web) for (const { v, f } of jobs) webInfo[v.id] = makeWebRendition(f.mp4, f.web, { dry })
  // archive keys first (immutable), then the stable keys, then the merged manifest
  const plan = []
  for (const tier of ["archive", "stable"])
    for (const { v, files } of jobs)
      for (const [name, file] of files)
        plan.push({ tier, variant: v.id, file, key: `${tier === "archive" ? archiveBase(p, kit) : stableBase(p, kit)}/${v.id}/${name}`, present: existsSync(file) })
  const mKey = `${stableBase(p, kit)}/manifest.json`
  // the manifest and catalogue entries as they will be written (durations and the checksums of a web rendition are read at ship time)
  const records = {}
  for (const { v, f } of jobs) {
    const u = variantUrls(p, kit, v)
    records[v.id] = {
      variant: v.id, market: v.market, lang: v.lang, version: p.version, sha: ap.variants[v.id], approvedAt: ap.at, durationSec: durationOf(f.mp4),
      urls: { mp4: u.stable.mp4, poster: u.stable.poster, vtt: u.stable.vtt, ...(web ? { web: u.stable.web } : {}), archive: u.archive.mp4, ...(web ? { archiveWeb: u.archive.web } : {}) },
    }
  }
  const variantsNow = { ...(p.cdn?.variants ?? {}), ...records }
  const manifestOf = () => ({ slug: slugV, brand: p.brand, project: p.id, title: p.title, generated: now(), variants: Object.values(variantsNow), illustrativeScenes: illustrativeScenes(p) })
  if (dry) {
    const q = { ...p, cdn: { ...p.cdn, variants: variantsNow, urls: { manifest: cdnUrl(mKey) } } }
    console.log(JSON.stringify({
      id: p.id, dry: true, slug: slugV, version: p.version, approvedBy: ap.by,
      keys: [...plan.map((x) => ({ tier: x.tier, key: x.key, url: cdnUrl(x.key), cache: cacheFor(x.key), source: x.file, present: x.present })), { tier: "manifest", key: mKey, url: cdnUrl(mKey), cache: cacheFor(mKey) }, { tier: "catalogue", key: "video/index.json", url: cdnUrl("video/index.json"), cache: cacheFor("video/index.json") }],
      webRendition: web ? Object.fromEntries(Object.entries(webInfo).map(([k, w]) => [k, { out: w.out, command: w.ffmpeg.join(" "), note: "encoded at ship time from the approved master" }])) : "skipped (--no-web)",
      archive: "at ship an existing archive object with another checksum stops the ship; a dry run makes no network call",
      manifestPreview: manifestOf(), indexPreview: indexEntry(q, p.version),
      verifyAfter: ["master", "poster", "captions", ...(web ? ["web-720"] : []), "archive master (immutable)", "manifest.json", "video/index.json lists the film and version"],
    }, null, 2))
    return
  }
  const conflicts = archiveConflicts(plan)
  if (conflicts.length) die(`refusing to ship: an approved revision is never rewritten, and these archive keys already hold other bytes:\n  ${conflicts.map((c) => `${c.key} (remote ${c.remote}, local ${c.local})`).join("\n  ")}\n  (if only ${WEB_NAME} differs, keep the existing ${WEB_NAME} in 08-render/<version>/ or ship with --no-web; a changed master needs a new revision)`)
  for (const x of plan) {
    if (x.file.endsWith(".mp4")) putVideo(x.file, x.key, `${p.id}/${x.variant}`)
    else {
      const put = putObject(x.file, x.key)
      if (put.overwritten) invalidate([`/${x.key}`])
    }
  }
  p.cdn = { ...p.cdn, slug: slugV, variants: variantsNow }
  const mPath = join(dirOf(p.id), "10-publishing", "manifest.json")
  writeJson(mPath, manifestOf())
  putObject(mPath, mKey)
  invalidate([`/${mKey}`])
  p.cdn.urls = { manifest: cdnUrl(mKey) }
  p.cdn.shippedAt = now()
  p.cdn.keys = plan.map((x) => x.key)
  save(p) // the catalogue below is built from the saved ledgers
  const idxFile = join(HOME, "_index", "video-index.json")
  mkdirSync(dirname(idxFile), { recursive: true })
  writeJson(idxFile, buildIndex({ approvedOnly: true }))
  putObject(idxFile, "video/index.json")
  invalidate(["/video/index.json"])
  // verify what a viewer would fetch; only a pass makes the stage done
  const res = verifyAfterShip(p, kit, jobs.map((j) => j.v))
  for (const { v } of jobs) setV(p, v.id, "cdn", res.variants[v.id].ok ? { status: "done", file: `cdn:${stableBase(p, kit)}/${v.id}`, at: now() } : { status: "failed", file: `cdn:${stableBase(p, kit)}/${v.id}`, at: now(), why: "verify failed" })
  if (res.ok) {
    p.stages.cdn = { status: "done", file: `cdn:${stableBase(p, kit)}`, at: now() }
    if (variantsOf(p).every((v) => vdone(p, v.id, "cdn"))) p.status = "shipped"
  } else if (p.stages.cdn?.status === "done") p.stages.cdn = { status: "failed", file: p.stages.cdn.file, at: now(), why: "verify failed" }
  save(p)
  console.log(JSON.stringify({ id: p.id, dry: false, shipped: jobs.map((j) => j.v.id), manifest: cdnUrl(mKey), keys: plan.map((x) => x.key), verified: res.ok, verify: res.variants }, null, 2))
  if (!res.ok) die(`shipped, but verify failed — the cdn stage is not done:\n${verifyFailures(res).join("\n")}\n  fix it, then: produce ship ${p.id} --verify`)
}

// build: per variant, piece.mjs writes the resolved script + the FilmCraft piece; assemble.mjs renders it.
function build(id) {
  const p = load(id)
  if (!variantMode(p)) die(`build needs markets: produce set ${id} markets sa,ae,eg,sd`)
  const vs = selectVariants(p)
  const dry = has("dry-run")
  const PIECE = join(HERE, "piece.mjs")
  const ASSEMBLE = join(HERE, "..", "..", "edit", "scripts", "fc", "assemble.mjs")
  const MEDIA = join(HERE, "..", "..", "edit", "scripts", "media.sh")
  if (!existsSync(PIECE)) die(`piece.mjs not found at ${PIECE} — it writes 03-script/variants/<v>.json and 06-production/editing/<v>.video.json; build cannot run without it`)
  const M = loadMarkets(), dir = dirOf(p.id)
  const results = []
  for (const v of vs) {
    const r = spawnSync("node", [PIECE, dir, v.id, ...(dry ? ["--dry-run"] : [])], { encoding: "utf8", maxBuffer: 1 << 26 })
    if (r.status !== 0) die(`piece.mjs failed for ${v.id}:\n${(r.stderr || r.stdout).slice(-800)}`)
    let out
    try { out = JSON.parse(r.stdout) } catch { die(`piece.mjs printed no JSON for ${v.id}:\n${r.stdout.slice(-400)}`) }
    const scriptF = resolveIn(p, out.script), pieceF = resolveIn(p, out.piece)
    const h = createHash("sha256")
    for (const f of [scriptF, pieceF]) h.update(existsSync(f) ? readFileSync(f) : r.stdout)
    h.update(JSON.stringify(M[v.market] ?? null))
    const hash = h.digest("hex").slice(0, 16)
    const prev = vst(p, v.id, "render")
    if (prev?.inputsHash === hash && existsSync(vMaster(p, v.id))) {
      results.push({ variant: v.id, status: "unchanged (inputs hash matches the last render) — skipped" })
      continue
    }
    if (dry) {
      results.push({ variant: v.id, status: "dry-run", script: rel(p, scriptF), piece: rel(p, pieceF), inputsHash: hash, wouldRun: `node assemble.mjs ${rel(p, pieceF)} --aspect 9:16 --deliver` })
      continue
    }
    if (!gateApproval(p, "script") && !has("force")) die(seriesRefusal(p, "script", `"build" renders heavy stages`) ?? `"build" renders heavy stages: sign the script off first (produce approve ${id} --gate script --version ${p.version} --by <login>), or pass --force`)
    const a = spawnSync("node", [ASSEMBLE, pieceF, "--aspect", "9:16", "--deliver"], { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "inherit"] })
    if (a.status !== 0) die(`assemble.mjs failed for ${v.id} (exit ${a.status})`)
    let rep
    try { rep = JSON.parse(a.stdout) } catch { die(`assemble.mjs printed no JSON report for ${v.id}`) }
    const d = (rep.delivered ?? []).find((x) => x.aspect === "9:16")
    if (!d?.file || !existsSync(d.file)) die(`assemble.mjs delivered no 9:16 file for ${v.id}`)
    const outDir = join(dir, "08-render", v.id)
    mkdirSync(outDir, { recursive: true })
    const master = join(outDir, "fb-9x16.mp4")
    writeFileSync(master, readFileSync(d.file))
    const poster = spawnSync("bash", [MEDIA, "poster", master, join(outDir, "poster.webp")], { encoding: "utf8" })
    if (poster.status !== 0) console.error(`produce: poster failed for ${v.id}: ${poster.stderr.slice(-200)}`)
    const spec = readJson(pieceF)
    if (spec.captions) {
      const srt = resolve(dirname(pieceF), spec.captions)
      if (existsSync(srt)) spawnSync("node", [join(HERE, "..", "..", "edit", "scripts", "media", "vtt.mjs"), srt, join(outDir, `${v.lang}.vtt`)], { encoding: "utf8" })
    }
    const voice = spec.voice ? resolve(dirname(pieceF), spec.voice) : join(dir, "07-audio", "voiceover", `${v.id}.wav`)
    if (existsSync(voice)) recordVariantStage(p, v.id, "audio", voice)
    else console.error(`produce: no voice file found for ${v.id}; audio stage not recorded`)
    recordVariantStage(p, v.id, "edit", pieceF)
    const rr = recordVariantStage(p, v.id, "render", master)
    rr.inputsHash = hash
    setV(p, v.id, "render", rr)
    save(p)
    results.push({ variant: v.id, status: "rendered", master: rel(p, master), sha: rr.sha, inputsHash: hash })
  }
  console.log(JSON.stringify({ id, dry, results }, null, 2))
}

// ---- validate (any project.json or shot-list.json) --------------------------------------------
function validateFile(f) {
  if (!f || !existsSync(f)) die("usage: validate <project.json|shot-list.json>", 2)
  const j = readJson(f)
  const isShot = Array.isArray(j.scenes)
  const errs = [...validate(j, schemaOf(isShot ? "shot-list" : "project")), ...(isShot ? shotListRules(j) : [])]
  console.log(errs.length ? errs.join("\n") : `ok (${isShot ? "shot-list" : "project"})`)
  process.exit(errs.length ? 1 : 0)
}

// ---- from-reference: a finished video becomes the seed of research + script -----------------------
const fmtTime = (t) => t.replace(",", ".").replace(/^00:/, "").replace(/\.\d+$/, "")
function parseSrt(text) {
  return text.replace(/\r/g, "").split(/\n{2,}/).map((blk) => {
    const l = blk.trim().split("\n")
    const i = l.findIndex((x) => x.includes("-->"))
    if (i < 0) return null
    const [a, b] = l[i].split("-->").map((x) => x.trim())
    return { time: `${fmtTime(a)}–${fmtTime(b)}`, line: l.slice(i + 1).join(" ").replace(/\|/g, "\\|").trim() }
  }).filter((x) => x && x.line)
}
// The reference's own audio becomes the voiceover: 48 kHz mono wav per variant, recorded as the voice source.
function extractVoiceover(p, src, ext, variants) {
  const dir = dirOf(p.id), outDir = join(dir, "07-audio", "voiceover")
  mkdirSync(outDir, { recursive: true })
  const first = join(outDir, `${variants[0].id}.wav`)
  const ex = spawnSync("ffmpeg", ["-y", "-v", "error", "-i", src, "-vn", "-ac", "1", "-ar", "48000", "-c:a", "pcm_s16le", first], { encoding: "utf8" })
  if (ex.status !== 0) die(`voiceover extract failed: ${(ex.stderr || ex.error?.message || "").trim().split("\n").pop()}`)
  const pr = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", first], { encoding: "utf8" })
  const durationSec = Math.round(Number.parseFloat((pr.stdout || "").trim()) * 100) / 100
  if (!Number.isFinite(durationSec) || durationSec <= 0) die(`voiceover has no audio: ${first}`)
  const sha = sha256(first)
  p.voice ??= {}
  for (const v of variants) {
    const f = join(outDir, `${v.id}.wav`)
    if (f !== first) copyFileSync(first, f)
    p.voice[v.id] = { source: `02-research/reference/video${ext}`, file: `07-audio/voiceover/${v.id}.wav`, kind: "source-video", sampleRate: 48000, channels: 1, durationSec, sha, at: now(), by: actor() }
  }
  save(p)
  console.error(`produce: voiceover -> ${variants.map((v) => `07-audio/voiceover/${v.id}.wav`).join(", ")} (${durationSec}s, 48 kHz mono)`)
  return variants.map((v) => ({ variant: v.id, file: `07-audio/voiceover/${v.id}.wav`, durationSec }))
}
// The reference's song leads the film: the stereo track, untouched, and HyperFrames' own beat map of it.
function beatgrid() {
  if (process.env.PRODUCE_BEATGRID) return process.env.PRODUCE_BEATGRID
  const base = join(homedir(), ".claude/plugins/cache/hyperframes/hyperframes")
  const byVersion = (a, b) => a.localeCompare(b, undefined, { numeric: true })
  const v = existsSync(base) ? readdirSync(base).sort(byVersion).reverse().find((x) => existsSync(join(base, x, "skills/music-to-video/scripts/analyze-beatgrid.py"))) : null
  return v ? join(base, v, "skills/music-to-video/scripts/analyze-beatgrid.py") : die("the beat analyser is missing: install the hyperframes plugin (music-to-video)")
}
function musicSeed(p, src, ext) {
  const dir = dirOf(p.id), file = "07-audio/music/source.wav", map = "02-research/reference/audiomap.json"
  const script = beatgrid()
  mkdirSync(join(dir, "07-audio/music"), { recursive: true })
  const wav = join(dir, file)
  const ex = spawnSync("ffmpeg", ["-y", "-v", "error", "-i", src, "-vn", "-ar", "48000", "-c:a", "pcm_s16le", wav], { encoding: "utf8" })
  if (ex.status !== 0) die(`track extract failed: ${(ex.stderr || ex.error?.message || "").trim().split("\n").pop()}`)
  const r = spawnSync("uv", ["run", "-q", "--no-project", "--with", "librosa", "--with", "numpy", "--with", "soundfile", "python", script, wav, "-o", join(dir, map)], { encoding: "utf8", maxBuffer: 1 << 26 })
  if (r.status !== 0 || !existsSync(join(dir, map))) die(`beat map failed: ${(r.stderr || r.error?.message || "").trim().split("\n").slice(-4).join("\n")}`)
  const a = probe(wav)
  p.music = { source: `02-research/reference/video${ext}`, file, map, durationSec: Math.round(a.duration * 100) / 100, channels: a.audio?.channels ?? null, sha: sha256(wav), licence: null, at: now(), by: actor() }
  p.stages.research = { status: "seeded", file: map, at: now() }
  save(p)
  console.error(`produce: track -> ${file} (${p.music.durationSec}s), beat map -> ${map}. No licence is recorded yet: the publish gate waits for it`)
  return p.music
}
function trackRules(sl, p) {
  if (!p.music) return []
  const sum = (sl.scenes ?? []).reduce((a, s) => a + (Number(s.durationS) || 0), 0)
  return Math.abs(sum - p.music.durationSec) <= 0.1 ? [] : [`the scenes add up to ${sum.toFixed(2)}s and the track is ${p.music.durationSec}s: they must match within 0.1s`]
}
function fromReferenceSeed(id, video, fresh = false) {
  if (has("music") && has("voiceover")) die("--music or --voiceover, not both: a film is led by a track or by a voice", 2)
  const p = load(id)
  const src = resolve(video)
  if (!existsSync(src)) die(`reference video not found: ${src}`)
  const voiceVariants = has("voiceover") ? selectVariants(p) : null // a project with several variants needs --variant <v> or --all
  const dir = dirOf(id), refDir = join(dir, "02-research", "reference")
  mkdirSync(refDir, { recursive: true })
  mkdirSync(join(dir, "03-script"), { recursive: true })
  const ext = (src.match(/\.[^.\/]+$/)?.[0] ?? ".mp4").toLowerCase()
  copyFileSync(src, join(refDir, `video${ext}`))
  console.error(`produce: copied reference -> 02-research/reference/video${ext}`)
  const voiceover = voiceVariants ? extractVoiceover(p, src, ext, voiceVariants) : null
  const fail = (m) => { console.error(`produce: reference transcription failed: ${m}\n  (the copy is kept at ${join(refDir, "video" + ext)})`); process.exit(1) }
  // contact sheet (best effort, never blocks the transcript)
  const cs = spawnSync("ffmpeg", ["-y", "-v", "error", "-i", src, "-vf", "fps=1/8,scale=180:-1,tile=8x2", "-frames:v", "1", join(refDir, "contact.png")], { encoding: "utf8" })
  if (cs.status !== 0) console.error(`produce: contact sheet failed: ${(cs.stderr || "").trim().split("\n").pop()}`)
  if (has("music")) {
    const music = musicSeed(p, src, ext)
    if (!fresh) console.log(JSON.stringify({ id, reference: `02-research/reference/video${ext}`, contact: "02-research/reference/contact.png", music }, null, 2))
    return
  }
  const tmp = mkdtempSync(join(tmpdir(), "produce-ref-"))
  try {
    const wav = join(tmp, "transcript.wav")
    const ex = spawnSync("ffmpeg", ["-y", "-v", "error", "-i", src, "-vn", "-ac", "1", "-ar", "16000", wav], { encoding: "utf8" })
    if (ex.status !== 0) fail(`audio extract: ${(ex.stderr || ex.error?.message || "").trim()}`)
    const lang = (p.langs?.[0] || "ar")
    const w = spawnSync("mlx_whisper", [wav, "--model", "mlx-community/whisper-large-v3-turbo", "--language", lang, "--output-format", "srt", "--output-dir", refDir], { encoding: "utf8", maxBuffer: 1 << 26 })
    if (w.status !== 0) fail(`mlx_whisper: ${(w.stderr || w.error?.message || "").trim().split("\n").slice(-6).join("\n")}`)
  } finally { rmSync(tmp, { recursive: true, force: true }) }
  const srtFile = join(refDir, "transcript.srt")
  if (!existsSync(srtFile)) fail("no transcript.srt was written")
  const rows = parseSrt(readFileSync(srtFile, "utf8"))
  const md = [`# Reference script — transcribed from ${basename(src)}`, "", ...(voiceover ? [`Voiceover: the video's own audio, ${voiceover.map((v) => v.file).join(", ")} (${voiceover[0].durationSec}s). The picture is planned over this timing.`, ""] : []), `Source: 02-research/reference/video${ext} · transcript: 02-research/reference/transcript.srt · whisper-large-v3-turbo (${p.langs?.[0] || "ar"}) · a machine draft, check it against the audio.`, "", "| # | time | line |", "| --- | --- | --- |", ...rows.map((r, i) => `| ${i + 1} | ${r.time} | ${r.line} |`), ""].join("\n")
  writeFileSync(join(dir, "03-script", "script.md"), md)
  p.stages.research = { status: "seeded", file: "02-research/reference/transcript.srt", at: now() }
  save(p)
  console.error(`produce: seeded 03-script/script.md (${rows.length} lines), research marked "seeded"`)
  if (!fresh) console.log(JSON.stringify({ id, reference: `02-research/reference/video${ext}`, transcript: "02-research/reference/transcript.srt", contact: "02-research/reference/contact.png", lines: rows.length, ...(voiceover ? { voiceover } : {}) }, null, 2))
}

// ---- readiness ---------------------------------------------------------------------------------
function readiness() {
  // A GUI app (Kun) starts us with a bare PATH: look where the tools actually live first.
  const HOMEDIR = process.env.HOME || ""
  process.env.PATH = [`${HOMEDIR}/.local/bin`, "/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin", `${HOMEDIR}/.cargo/bin`, process.env.PATH || "/usr/bin:/bin"].join(":")
  const fix = has("fix"), asJson = has("json")
  const rows = [] // {name, level: ok|warn|fail, critical, detail}
  const add = (name, level, detail, critical = true) => rows.push({ name, level, critical, detail })
  const run1 = (c, a, o = {}) => spawnSync(c, a, { encoding: "utf8", timeout: 60000, ...o })
  const first = (r) => ((r.stdout || r.stderr || "").trim().split("\n")[0] || "").slice(0, 100)
  const onPath = (c) => run1("/bin/sh", ["-c", `command -v ${c}`]).stdout.trim()

  let r = run1("ffmpeg", ["-version"])
  add("ffmpeg", r.status === 0 ? "ok" : "fail", r.status === 0 ? first(r) : "not found (brew install ffmpeg)")
  r = run1("blender", ["--version"])
  add("blender", r.status === 0 ? "ok" : "fail", r.status === 0 ? first(r) : "not found (brew install --cask blender)")
  const fc = process.env.FILMCRAFT_CLI || join(homedir(), ".local", "bin", "filmcraft-cli")
  if (!existsSync(fc)) add("filmcraft-cli", "fail", `missing: ${fc}`)
  else {
    let q = run1(fc, ["--version"])
    if (q.status !== 0) q = run1(fc, ["--help"])
    add("filmcraft-cli", q.status === 0 ? "ok" : "fail", q.status === 0 ? `${fc} ${first(q).slice(0, 40)}` : `${fc} exits ${q.status}`)
  }
  const mw = onPath("mlx_whisper")
  add("mlx_whisper", mw ? "ok" : "fail", mw || "not on PATH (uv tool install mlx-whisper)")
  const uv = onPath("uv")
  add("uv", uv ? "ok" : "fail", uv || "not on PATH (brew install uv)")

  // Playwright browsers for the media runtime
  const MEDIA_RT = process.env.MEDIA_RT || join(homedir(), ".local", "share", "databayt", "media")
  const cli = join(MEDIA_RT, "node_modules", "playwright-core", "cli.js")
  const browserState = () => {
    try {
      const pw = createRequire(join(MEDIA_RT, "package.json"))("playwright-core")
      const out = {}
      for (const n of ["webkit", "chromium"]) { const e = pw[n].executablePath(); out[n] = e && existsSync(e) }
      return out
    } catch (e) { return { error: e.message.split("\n")[0] } }
  }
  let bs = browserState()
  if (bs.error) add("playwright browsers", "fail", `${bs.error} (bash ~/.claude/skills/edit/scripts/media.sh setup)`)
  else {
    if (fix && !(bs.webkit && bs.chromium)) {
      console.error("readiness: installing playwright webkit chromium …")
      spawnSync("node", [cli, "install", "webkit", "chromium"], { stdio: ["ignore", 2, 2] }) // progress to stderr: stdout stays JSON
      bs = browserState()
    }
    const missing = ["webkit", "chromium"].filter((n) => !bs[n])
    add("playwright browsers", missing.length ? "fail" : "ok", missing.length ? `missing ${missing.join(", ")} (readiness --fix)` : `webkit + chromium in ${MEDIA_RT}`)
  }

  // disk
  const df = run1("df", ["-k", "/"]).stdout.trim().split("\n").pop().split(/\s+/)
  const freeGb = Number(df[3]) / 1048576
  // ≥ 15 GB is comfortable for renders; 8–15 still works (orange); under 8 a render can fail mid-way (red)
  add("disk free on /", freeGb >= 15 ? "ok" : freeGb >= 8 ? "warn" : "fail", `${freeGb.toFixed(1)} GB (comfortable ≥ 15, minimum 8)`)
  // power
  const pm = run1("pmset", ["-g", "batt"]).stdout
  const pct = Number(/(\d+)%/.exec(pm)?.[1])
  const ac = /AC Power/.test(pm)
  add("power", !ac && pct < 30 ? "warn" : "ok", ac ? `AC${Number.isFinite(pct) ? ` (${pct}%)` : ""}` : `battery ${Number.isFinite(pct) ? pct + "%" : "?"}${pct < 30 ? " — plug in before a render" : ""}`, false)
  // Kun.app freshness
  const app = "/Applications/Kun.app/Contents/MacOS/machine"
  if (!existsSync(app)) add("Kun.app", "warn", "not installed", false)
  else {
    const m = Math.floor(statSync(app).mtimeMs / 1000)
    const g = run1("git", ["-C", join(homedir(), "machine"), "log", "-1", "--format=%ct", "origin/main"])
    const head = Number(g.stdout.trim())
    if (!head) add("Kun.app", "warn", "built " + new Date(m * 1000).toISOString().slice(0, 10) + "; ~/machine origin/main not readable", false)
    else add("Kun.app", m >= head ? "ok" : "warn", m >= head ? "newer than machine origin/main" : `older than machine origin/main by ${((head - m) / 86400).toFixed(1)} d — rebuild`, false)
  }
  // MCP presence
  let servers = null
  try { servers = Object.keys(readJson(join(homedir(), ".claude.json")).mcpServers ?? {}) } catch {}
  for (const n of ["blender", "blender-lab", "filmcraft", "filmcraft-desktop"]) add(`mcp ${n}`, servers === null ? "warn" : servers.includes(n) ? "ok" : "warn", servers === null ? "~/.claude.json unreadable" : servers.includes(n) ? "registered" : "not in ~/.claude.json mcpServers", false)
  // Gemini key — same sources as edit/scripts/media/voice.mjs (env, then kun/.env); value never printed
  let key = !!process.env.GEMINI_API_KEY?.trim()
  if (!key) try { key = /^GEMINI_API_KEY=["']?\S+/m.test(readFileSync(join(KUN_DIR, ".env"), "utf8")) } catch {}
  add("GEMINI_API_KEY", key ? "ok" : "fail", key ? "present" : "absent (env or kun/.env)")

  // every row that is not ok names the one command that fixes it (`fix` is additive: name/level/critical/detail are unchanged)
  const FIX = {
    ffmpeg: "brew install ffmpeg", blender: "brew install --cask blender", "filmcraft-cli": `build or restore ${fc}`, mlx_whisper: "uv tool install mlx-whisper", uv: "brew install uv",
    "playwright browsers": "produce readiness --fix", "disk free on /": "bash ~/.claude/scripts/disk.sh clean", power: "plug in the charger", "Kun.app": "cd ~/machine && pnpm tauri build",
    GEMINI_API_KEY: "put GEMINI_API_KEY=<key> in kun/.env",
  }
  for (const x of rows) if (x.level !== "ok") x.fix = FIX[x.name] ?? (x.name.startsWith("mcp ") ? `claude mcp add ${x.name.slice(4)} (or /mcp-doctor)` : null)
  const okAll = rows.every((x) => !x.critical || x.level === "ok")
  if (asJson) console.log(JSON.stringify({ ok: okAll, rows }, null, 2))
  else {
    const w = Math.max(...rows.map((x) => x.name.length))
    for (const x of rows) console.log(`${x.level === "ok" ? "✓" : x.level === "warn" ? "!" : "✗"} ${x.name.padEnd(w)}  ${x.detail}${x.fix ? `\n  ${" ".repeat(w)}  fix: ${x.fix}` : ""}`)
    console.log(okAll ? "\nready (every critical check passes)" : "\nNOT ready — " + rows.filter((x) => x.critical && x.level !== "ok").map((x) => x.name).join(", "))
  }
  process.exit(okAll ? 0 : 1)
}

// ---- lines: the script's Voice column as the lines voice.mjs takes ---------------------------------------------------
const splitRow = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"))
function voiceLines(md, lang) {
  const rows = md.split("\n"), tables = []
  for (let i = 0; i < rows.length; i++) {
    if (!/^\s*\|/.test(rows[i]) || !/^\s*\|[\s:|-]+\|\s*$/.test(rows[i + 1] ?? "")) continue
    const header = splitRow(rows[i]), body = []
    let j = i + 2
    for (; j < rows.length && /^\s*\|/.test(rows[j]); j++) body.push(splitRow(rows[j]))
    tables.push({ header, body })
    i = j
  }
  const voiceCols = (t) => t.header.map((h, k) => [h, k]).filter(([h]) => /voice/i.test(h) && !/\bid\b/i.test(h))
  const t = tables.find((x) => voiceCols(x).length)
  if (!tables.length) return { error: "the script has no beats table (a Markdown table with a Voice column)" }
  if (!t) return { error: `the script has no Voice column: its tables have the columns ${tables.map((x) => `[${x.header.join(" | ")}]`).join(" ; ")}` }
  let cols = voiceCols(t)
  if (cols.length > 1) {
    const mine = cols.filter(([h]) => lang && new RegExp(`\\b${lang}\\b`, "i").test(h))
    if (mine.length !== 1) return { error: `the Voice column is ambiguous (${cols.map(([h]) => h).join(" / ")}) — pass --variant <market>-<lang> so the language picks one` }
    cols = mine
  }
  const [column, k] = cols[0]
  const lines = t.body.map((r) => (r[k] ?? "").trim()).filter(Boolean)
  if (!lines.length) return { error: `the Voice column "${column}" is empty` }
  return { column, lines }
}
function linesCmd(id) {
  const p = load(id)
  const v = selectVariants(p, { optional: true })
  const variant = v.length === 1 ? v[0] : null
  const file = join(dirOf(id), "03-script/script.md")
  if (!existsSync(file)) die(`no script yet: ${file}`)
  const r = voiceLines(readFileSync(file, "utf8"), variant?.lang)
  if (r.error) die(`lines: ${r.error}`)
  const lang = variant?.lang ?? p.langs?.[0] ?? "ar"
  const dialect = variant ? dialectOf(p, variant).dialect : p.dialect ?? null
  // the shape voice.mjs `gen` reads: { lang, dialect, lines: [string] }
  const script = { lang, ...(dialect ? { dialect } : {}), lines: r.lines }
  const out = opt("out")
  if (out) writeFileSync(resolve(out), JSON.stringify(script, null, 2) + "\n")
  if (has("json")) return console.log(JSON.stringify({ id, variant: variant?.id ?? null, column: r.column, count: r.lines.length, out: out ? resolve(out) : null, ...script }, null, 2))
  r.lines.forEach((l, i) => console.log(`${String(i + 1).padStart(2, "0")}  ${l}`))
  console.error(`produce: ${r.lines.length} line(s) from "${r.column}" (${lang}${dialect ? `, ${dialect}` : ""})${out ? ` → ${resolve(out)}` : " — nothing written; add --out <file> for the voice script"}`)
}

// ---- stalled: human gates that have waited too long -------------------------------------------------
// The next action of a film is a person's when a gate is due: script (script stage done, not signed), look (visual
// done, not signed), version (qa passed on every variant, not approved), publish (on the CDN, not approved).
// "Waiting since" is the time of the stage record that made the gate due.
function dueGates(p) {
  const out = []
  const vm = variantMode(p)
  const at = (st) => st?.at ?? null
  const due = (gate, since) => out.push({ gate, since, ...(seriesWait(p, gate) ? { series: seriesWait(p, gate) } : {}) })
  if (done(p, "script") && !gateApproval(p, "script")) due("script", at(p.stages.script))
  if (done(p, "visual") && !gateApproval(p, "look")) due("look", at(p.stages.visual))
  const qaRecs = vm ? variantsOf(p).map((v) => vst(p, v.id, "qa")) : [p.stages.qa]
  const qaPassed = qaRecs.length > 0 && qaRecs.every((r) => r?.status === "passed")
  if (qaPassed && !approval(p, "version")) out.push({ gate: "version", since: qaRecs.map(at).filter(Boolean).sort().at(-1) ?? null })
  if (approval(p, "version") && done(p, "cdn") && !gateApproval(p, "publish")) due("publish", at(p.stages.cdn))
  return out
}
function stalledList(hours) {
  const t = Date.now(), out = []
  for (const d of existsSync(HOME) ? readdirSync(HOME) : []) {
    if (d.startsWith("_")) continue
    let p
    try { p = readJson(join(HOME, d, "project.json")) } catch { continue }
    for (const g of dueGates(p)) {
      const ms = g.since ? t - Date.parse(g.since) : NaN
      if (!Number.isFinite(ms)) continue
      const h = ms / 36e5
      if (h >= hours) out.push({ id: p.id, gate: g.gate, since: g.since, hours: Math.floor(h), days: Math.floor(h / 24), issue: p.issue ?? null, ...(g.series ? { series: g.series } : {}) })
    }
  }
  return groupSeriesRows(out).sort((a, b) => b.hours - a.hours)
}
const waited = (x) => (x.hours >= 48 ? `${x.days}d` : `${x.hours}h`)
function stalledCmd() {
  const hours = Number(opt("hours", "48"))
  if (!Number.isFinite(hours) || hours < 0) die("--hours takes a number of hours", 2)
  const list = stalledList(hours)
  if (has("json")) return console.log(JSON.stringify(list, null, 2))
  if (!list.length) return console.log(`no human gate has waited more than ${hours}h`)
  for (const x of list) {
    if (x.text) console.log(`${x.text}  waiting ${waited(x)}  (since ${x.since})\n  fix: produce ${x.fix}`)
    else console.log(`${x.id}  ${x.gate} gate waiting ${waited(x)}  (since ${x.since})${x.issue ? `  ${x.issue}` : ""}`)
  }
}

// ---- friction: what the productions learned, filed once ----------------------------------------------------
// Bullets of ~/media/_projects/*/09-quality/friction.md (under `## <date> — <what>` headings) become one issue.
// Filed bullets are remembered by hash in <HOME>/_index/friction-filed.json so the next run lists only new ones.
const FRICTION_STATE = () => join(HOME, "_index", "friction-filed.json")
const frictionHash = (project, text) => createHash("sha256").update(`${project}\n${text}`).digest("hex").slice(0, 12)
function frictionItems() {
  const state = existsSync(FRICTION_STATE()) ? readJson(FRICTION_STATE()) : {}
  const filed = state.filed ?? {}
  const items = []
  for (const d of (existsSync(HOME) ? readdirSync(HOME) : []).sort()) {
    const f = join(HOME, d, "09-quality", "friction.md")
    if (d.startsWith("_") || !existsSync(f)) continue
    let section = "undated"
    for (const line of readFileSync(f, "utf8").split("\n")) {
      const h = /^##\s+(.+?)\s*$/.exec(line)
      if (h) { section = h[1]; continue }
      const b = /^\s*[-*]\s+(.+?)\s*$/.exec(line)
      if (!b) continue
      const hash = frictionHash(d, b[1])
      if (!filed[hash]) items.push({ project: d, section, text: b[1], hash })
    }
  }
  return { items, state }
}
function frictionCmd() {
  const { items, state } = frictionItems()
  if (!items.length) return console.log("no unfiled friction")
  const title = `video: friction from productions (${items.length} items)`
  const labels = ["dept:video", "P2"]
  const byProject = new Map()
  for (const it of items) {
    if (!byProject.has(it.project)) byProject.set(it.project, new Map())
    const secs = byProject.get(it.project)
    if (!secs.has(it.section)) secs.set(it.section, [])
    secs.get(it.section).push(it.text)
  }
  const body = ["Collected from `09-quality/friction.md` of the productions. Each item is something that slowed a film down; fix the line, not the film.", "",
    ...[...byProject].flatMap(([proj, secs]) => [`### ${proj}`, "", ...[...secs].flatMap(([sec, texts]) => [`**${sec}**`, ...texts.map((t) => `- ${t}`), ""])])].join("\n").trim() + "\n"
  if (!has("create")) return console.log(`title: ${title}\nlabels: ${labels.join(", ")}\n(draft: --create files it in ${opt("repo", DEFAULT_REPO)} and marks these ${items.length} items filed)\n\n${body}`)
  const why = refusePublic({ title, body })
  if (why) die(`refusing to create: ${why}`)
  const repo = opt("repo", DEFAULT_REPO)
  ensureLabels(repo, labels)
  const url = gh(["issue", "create", "--repo", repo, "--title", title, "--body", body, ...labels.flatMap((l) => ["--label", l])])
  const at = now()
  state.filed = { ...(state.filed ?? {}) }
  for (const it of items) state.filed[it.hash] = { issue: url, project: it.project, at }
  mkdirSync(dirname(FRICTION_STATE()), { recursive: true })
  writeJson(FRICTION_STATE(), state)
  console.log(url)
}

// `list [--json] [--repo <brand>]` — every project, newest first, with its next stage: what Machine's
// "Continue" branch lists. A project folder without a readable project.json is skipped.
// The newest moment the ledger recorded for a film: a stage, a version's stage, an approval or a ship.
const lastAt = (p) => {
  const ts = [p.createdAt, p.cdn?.shippedAt, ...(p.approvals ?? []).map((x) => x?.at), ...Object.values(p.stages ?? {}).map((x) => x?.at)]
  for (const vs of Object.values(p.variantStages ?? {})) for (const x of Object.values(vs ?? {})) ts.push(x?.at)
  return ts.filter((t) => typeof t === "string" && t).sort().pop() ?? null
}
// Each version of a film and whether it is on the CDN, with the master's address once it is: what Machine's film
// mirror sends to kun (databayt/machine#214). A film with no markets is one version, named by its revision.
const versionRows = (p) => {
  if (!variantMode(p)) {
    const shipped = ["done", "passed"].includes(p.stages?.cdn?.status)
    const url = p.cdn?.urls?.master
    return [{ id: p.version, shipped, ...(shipped && typeof url === "string" ? { url } : {}) }]
  }
  return variantsOf(p).map((v) => {
    const shipped = vdone(p, v.id, "cdn")
    const url = p.cdn?.variants?.[v.id]?.urls?.mp4
    return { id: v.id, shipped, ...(shipped && typeof url === "string" ? { url } : {}) }
  })
}
function listCmd() {
  const repo = opt("repo")
  const out = []
  for (const d of existsSync(HOME) ? readdirSync(HOME) : []) {
    if (d.startsWith("_")) continue
    let p
    try { p = readJson(join(HOME, d, "project.json")) } catch { continue }
    if (repo && p.brand !== repo) continue
    const vm = !!p.markets?.length
    const next = (vm ? STAGES.filter((x) => !PER_VARIANT.includes(x.key)) : STAGES).find((s) => !p.stages?.[s.key])
    out.push({ id: p.id, title: p.title, brand: p.brand, category: p.category, subject: p.subject, version: p.version, status: p.status,
      createdAt: p.createdAt, next: next ? next.key : vm ? "build" : "done", focus: p.focus ?? [], variants: vm ? variantsOf(p).map((v) => v.id) : p.langs ?? [],
      identity: p.identity ?? p.brand, markets: p.markets ?? [], langs: p.langs ?? [], updatedAt: lastAt(p), versions: versionRows(p), dir: join(HOME, d) })
  }
  out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  if (has("json")) console.log(JSON.stringify(out, null, 2))
  else for (const x of out) console.log(`${x.id}  [${x.status}]  next: ${x.next}${x.focus.length ? `  focus ${x.focus.join(",")}` : ""}`)
}

// ---- dispatch --------------------------------------------------------------------------------
// `types [--brand b] [--json]` — a brand's film types, what each subject names, the defaults and the URL pattern. Zero tokens.
function typesCmd() {
  const doc = typesDoc()
  if (!doc) die("departments/video/types.json not found", 1)
  const brands = opt("brand") ? [opt("brand")] : Object.keys(doc.brands)
  for (const b of brands) if (!doc.brands[b]) die(`unknown brand ${b}; brands: ${Object.keys(doc.brands).join(", ")}`, 2)
  const out = brands.map((b) => {
    const cdn = loadBrand(b).cdn
    return { brand: b, cdn, pattern: `https://${CDN_HOST}/video/${cdn}/<type>/<subject>/<market>-<lang>/fb-9x16.mp4`, id: `${b}-<type>-<subject>-v<NNN>`,
      types: doc.brands[b].map((t) => ({ id: t, label: doc.types[t].label.en, say: doc.types[t].say.en, what: doc.types[t].hint.en, subject: doc.types[t].subject, defaults: doc.types[t].defaults })) }
  })
  if (has("json")) return console.log(JSON.stringify(opt("brand") ? out[0] : out, null, 2))
  for (const o of out) {
    console.log(`${o.brand}  id ${o.id}\n  url ${o.pattern}`)
    const w = Math.max(...o.types.map((t) => t.id.length)) + 2
    for (const t of o.types) console.log(`  ${t.id.padEnd(w)}${t.label.padEnd(14)}${t.defaults.length} ${t.defaults.ratio} ${t.defaults.platform.padEnd(10)} subject: ${t.subject.hint}`)
  }
}

// ---- doc (a stage's Markdown as a ready Claude Docs payload; read-only) ---------------------------
const DOC_FILES = { plan: "00-plan/plan.md", script: "03-script/script.md", storyboard: "04-storyboard/storyboard.md", look: "06-production/look.md" }
const localDate = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }
// Strip front matter + HTML comments; neutralise literal chip tokens so source text can never become a chip.
function cleanDocText(t) {
  return t.replace(/^﻿/, "").replace(/\r\n?/g, "\n").replace(/^---\n[\s\S]*?\n---\n?/, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<\?claude/g, "&lt;?claude")
}
const tableCells = (l) => l.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).length
// Every pipe table in a section: separator row present, each row's cell count equal to the header's.
function tableWarnings(heading, body) {
  const w = []
  const lines = body.split("\n")
  let inFence = false
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) { inFence = !inFence; continue }
    if (inFence || !/^\s*\|/.test(lines[i])) continue
    let j = i
    while (j < lines.length && /^\s*\|/.test(lines[j])) j++
    const block = lines.slice(i, j)
    const n = tableCells(block[0])
    if (!block[1] || !/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(block[1])) w.push(`${heading}: table at line ${i + 1} has no separator row under its header`)
    block.forEach((row, k) => {
      if (k === 1 || tableCells(row) === n) return
      w.push(`${heading}: table row ${k + 1} (line ${i + k + 1}) has ${tableCells(row)} cells, header has ${n}`)
    })
    i = j - 1
  }
  return w
}
function docCmd(id, kind) {
  if (!id || !DOC_FILES[kind]) die("usage: doc <ID> <plan|script|storyboard|look> [--file <rel>] [--json]", 2)
  const p = load(id)
  const relFile = opt("file") || DOC_FILES[kind]
  const abs = resolveIn(p, relFile)
  if (!existsSync(abs)) die(`no ${kind} file at ${abs}${opt("file") ? "" : ` (default for ${kind}; pass --file <rel> to use another)`}`)
  const lines = cleanDocText(readFileSync(abs, "utf8")).split("\n")
  let title = null, start = 0, inFence = false
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) inFence = !inFence
    if (!inFence && /^# \S/.test(lines[i])) { title = lines[i].slice(2).trim(); start = i + 1; break }
  }
  const warnings = []
  if (!title) { title = `${p.title} — ${kind}`; warnings.push(`no "# " title line in ${relFile}; used "${title}"`) }
  const secs = []
  const lead = []
  let cur = null
  inFence = false
  for (const l of lines.slice(start)) {
    if (/^\s*(```|~~~)/.test(l)) inFence = !inFence
    const h = !inFence && /^## \S/.test(l) ? l.slice(3).trim() : null
    if (h) { cur = { heading: h, body: [] }; secs.push(cur) } else (cur ? cur.body : lead).push(l)
  }
  const trim = (a) => a.join("\n").replace(/^\n+|\s+$/g, "")
  const KIND_HEADING = { plan: "Plan", script: "Script", storyboard: "Shot list", look: "Look" }
  let sections = secs.map((s) => ({ heading: s.heading, body: trim(s.body) }))
  let leadText = trim(lead)
  if (!sections.length) { sections = [{ heading: KIND_HEADING[kind], body: leadText }]; leadText = "" }
  else {
    // keep the lead short: the first table / fenced code / list item and all after it open the first section
    const at = lead.findIndex((l) => /^\s*(```|~~~)/.test(l) || /^\s*\|/.test(l) || /^\s*([-*+]|\d+[.)])\s+\S/.test(l))
    let head = trim(at >= 0 ? lead.slice(0, at) : lead)
    let moved = at >= 0 ? trim(lead.slice(at)) : ""
    const paras = head.split(/\n{2,}/).filter(Boolean)
    if (head.length > 600 && paras.length > 1) { head = paras[0]; moved = [paras.slice(1).join("\n\n"), moved].filter(Boolean).join("\n\n") }
    if (moved) sections.unshift({ heading: KIND_HEADING[kind], body: moved })
    leadText = head
  }
  const blocks = { asof: { type: "date", value: localDate() }, me: { type: "mention", user: "me" } }
  const fills = []
  sections.forEach((s, i) => {
    const key = `s${i + 1}`
    blocks[key] = { type: "pending", intent: `${s.heading}: from ${relFile}` }
    fills.push({ key, heading: s.heading, markdown: `## ${s.heading}\n\n${s.body}`.replace(/\s+$/, "") })
    warnings.push(...tableWarnings(s.heading, s.body))
  })
  warnings.push(...tableWarnings("lead", leadText))
  const markdown = [`# ${title}`, "<?claude block asof?> · <?claude block me?>", ...(leadText ? [leadText] : []), ...fills.map((f) => `<?claude block ${f.key}?>`)].join("\n\n")
  const existing = p.docs?.[kind] ?? null
  const out = {
    id: p.id, kind, source: abs,
    birth: { container: { kind: "project", create: { name: title, doc: { blocks, markdown } } }, batch: [] },
    fills, warnings,
    record: `node ~/.claude/skills/produce/scripts/produce.mjs set ${p.id} doc ${kind} <url>`,
    existing,
  }
  if (has("json")) return console.log(JSON.stringify(out, null, 2))
  if (existing) console.log(`!! A ${kind} doc already exists: ${existing.url} (recorded ${existing.at}). Edit that doc; do not make a second one.`)
  console.log(`${p.id}  ${kind} doc  "${title}"\n  source: ${abs}\n  ${fills.length} section(s): ${fills.map((f) => f.heading).join(" · ")}`)
  console.log(warnings.length ? `  warnings (${warnings.length}):\n${warnings.map((x) => `    - ${x}`).join("\n")}` : "  warnings: none")
  console.log(`  record: ${out.record}\n  (payload: re-run with --json)`)
}

const [cmd, ...rest] = pos()
const run = {
  init,
  status: () => status(rest[0]),
  set: () => setField(rest[0], rest[1], rest[2]),
  advance: () => advance(rest[0], rest[1]),
  approve: () => approve(rest[0]),
  cost: () => cost(rest[0]),
  issue: () => issue(rest[0]),
  order: () => orderCmd(rest[0], rest[1]),
  submit: () => submitCmd(rest[0], rest.slice(1)),
  ship: () => ship(rest[0]),
  url: () => urlCmd(rest[0]),
  utm: () => utmCmd(rest[0]),
  types: typesCmd,
  lock: () => lockCmd(rest[0], rest[1]),
  unlock: () => unlockCmd(rest[0], rest[1]),
  plan: () => planCmd(rest[0]),
  mirror: () => mirrorCmd(rest[0]),
  build: () => build(rest[0]),
  index,
  validate: () => validateFile(rest[0]),
  readiness,
  list: listCmd,
  stalled: stalledCmd,
  friction: frictionCmd,
  doc: () => docCmd(rest[0], rest[1]),
  lines: () => linesCmd(rest[0]),
  series: () => seriesCmd(rest),
  "from-reference": () => fromReferenceSeed(rest[0], rest[1]),
}[cmd]
if (!run) die("usage: produce <init|list|types|series|set|status|advance|approve|lock|unlock|plan|mirror|cost|issue|order|submit|url|utm|build|ship|index|validate|readiness|stalled|friction|doc|lines|from-reference> …  (see the header of this file)", 2)
run()
