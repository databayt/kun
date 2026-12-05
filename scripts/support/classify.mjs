// classify.mjs — decide what an inbox-door case needs: a guide, a code change, or both.
//   loop.mjs classify [--school s] [--case id] [--dry-run]       ingest runs it after read (--no-classify skips)
// inbox.mjs creates a case per report / chatbot / whatsapp item at stage "ingest" with a private raw file; read.mjs turns its media
// into text. This step moves it on. First the keyword triage ($0): a case the guides or live KB already cover is a guide, no lane call.
// Otherwise (jobs.$support.intake or live) the haiku lane reads the case with the formula departments/support/formulas/support.intake.classify.md
// and answers one JSON verdict { kind, topic, tier, guideSlug, confidence, reason, formula }. The formula is rendered to Markdown
// (private: ~/.cache/support/<school>/prompts/<case>.md, 0600) and, for change / both, becomes the body of the work order issue
// (scrub-gated, exactly like a WhatsApp work order: blocked = not posted, not trimmed). guide -> stage draft; change / both -> tier >= 2,
// stage diagnose (or fix). The inbox item is PATCHed "guide" or "change". Never fatal: a failing case is counted (classifyTries, cap 3) and left.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  STATE_DIR, KUN_DIR, readJson, writeJson, scrubBatch, runLane, UNTRUSTED_ARGS, LANE_SANDBOX, school as schoolCfg, privateDir, supportFlag, isLive, guides, guideBySlug,
  parseJsonObject, topicOf, TRIAGE_TOPICS, TOPIC_GUIDE,
} from "./lib.mjs";
import { inboxBase, inboxToken } from "./inbox.mjs";
import { triage, issueFor, canPost, applyRoute, placeWorkOrder, loadRaw, rawPath } from "./route.mjs";

// A school the scrub can name-check: it has a support config with a schoolId (its roster comes from prod).
function hasRoster(name, override) {
  if (override) return override(name);
  try { return !!schoolCfg(name)?.schoolId; } catch { return false; }
}
export const MAX_PER_TICK = 10; // a burst (a Groq outage turns every chatbot turn into an item) waits for the next tick
export const MAX_TRIES = 3; // a case whose verdict fails this many runs waits for a person until `classify --case <id>`
export const FORMULA = "departments/support/formulas/support.intake.classify.md";
const KINDS = ["guide", "change", "both"];
const iso = (d = new Date()) => d.toISOString();
const isStr = (v) => typeof v === "string" && v.trim().length > 0;
const strs = (v) => Array.isArray(v) && v.length > 0 && v.every(isStr);

// The formula body (front matter dropped) with {{slots}} filled; an unknown slot becomes "none".
export function renderPrompt(slots, root = KUN_DIR) {
  const src = fs.readFileSync(path.join(root, FORMULA), "utf8");
  const m = /^---\s*\n[\s\S]*?\n---\s*\n([\s\S]*)$/.exec(src);
  return (m ? m[1] : src).trim().replace(/\{\{(\w+)\}\}/g, (_, k) => (slots[k] == null || slots[k] === "" ? "none" : String(slots[k])));
}

// The verdict, or { error }. Strict on shape: a wrong enum, tier, or a formula missing a field is invalid.
export function validateVerdict(v) {
  if (!v || typeof v !== "object") return { error: "no JSON object" };
  if (!KINDS.includes(v.kind)) return { error: "kind is not guide|change|both" };
  if (!TRIAGE_TOPICS.includes(v.topic)) return { error: "topic is not one of the existing topics" };
  if (!Number.isInteger(v.tier) || v.tier < 0 || v.tier > 3) return { error: "tier is not 0-3" };
  if (typeof v.confidence !== "number" || v.confidence < 0 || v.confidence > 1) return { error: "confidence is not 0-1" };
  if (v.guideSlug != null && typeof v.guideSlug !== "string") return { error: "guideSlug is not a string or null" };
  const f = v.formula;
  if (!f || typeof f !== "object") return { error: "formula missing" };
  if (!isStr(f.task) || !isStr(f.context) || !isStr(f.deliverable)) return { error: "formula needs task, context and deliverable" };
  if (!strs(f.references) || !strs(f.constraints) || !strs(f.acceptance)) return { error: "formula needs references, constraints and acceptance lists" };
  return { ok: true };
}

// The formula as Markdown: Task, Context, References, Constraints, Deliverable, Acceptance (a checklist).
export function formulaMarkdown(f) {
  const list = (a) => a.map((x) => "- " + x).join("\n");
  return ["## Task", f.task, "", "## Context", f.context, "", "## References", list(f.references), "", "## Constraints", list(f.constraints), "",
    "## Deliverable", f.deliverable, "", "## Acceptance", f.acceptance.map((x) => "- [ ] " + x).join("\n")].join("\n");
}

const guideLines = () => guides().map((g) => "- " + g.slug + ": " + (g.title?.en || g.title?.ar || g.title || "")).join("\n");

// opts: { lane, scrub, spawn, fetch, triage, stateDir, now, dryRun, school, caseId, base, token, flags: { intake, live, post }, kunDir, log }
export async function runClassify(opts = {}) {
  const lane = opts.lane || runLane, scrub = opts.scrub || scrubBatch, spawn = opts.spawn || spawnSync, f = opts.fetch || globalThis.fetch;
  const tri = opts.triage || triage, log = opts.log || (() => {}), kunDir = opts.kunDir || KUN_DIR;
  const flags = { intake: supportFlag("intake"), live: isLive(), post: canPost(), ...(opts.flags || {}) };
  const dir = opts.stateDir || STATE_DIR, CASES = path.join(dir, "cases.json"), META = path.join(dir, "cases-meta.json");
  const now = opts.now || (() => new Date()), dry = !!opts.dryRun;
  const store = readJson(CASES, { updated: null, cases: [] }), meta = readJson(META, {});
  const todo = store.cases.filter((c) => c.door && c.stage === "ingest" && (!opts.school || c.school === opts.school) &&
    (opts.caseId ? c.id === opts.caseId : (c.classifyTries || 0) < MAX_TRIES) &&
    (!c.media || c.readAt || (c.readTries || 0) >= MAX_TRIES));
  const out = { candidates: todo.length, guide: 0, change: 0, failed: 0, skipped: 0, patched: 0, dryRun: dry || undefined, cases: [] };
  if (!opts.caseId && todo.length > MAX_PER_TICK) { log("classify: " + todo.length + " candidates, taking " + MAX_PER_TICK + " this tick"); todo.length = MAX_PER_TICK; }
  if (dry) { for (const c of todo) { log("classify (dry-run): would classify " + c.id + " (" + c.door + ")"); out.cases.push(c.id); } return out; }
  if (!todo.length) return out;

  const base = opts.base || inboxBase(), token = opts.token ?? inboxToken();
  const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
  const gatedLog = new Set();

  for (const c of todo) {
    const m = (meta[c.id] ||= {});
    const raw = loadRaw(c);
    if (!raw) { out.skipped++; log("classify: " + c.id + " has no raw case file"); continue; }
    const rf = path.join(privateDir(c.school, "readings"), c.id + ".md");
    const reading = fs.existsSync(rf) ? fs.readFileSync(rf, "utf8").trim() : "";
    const text = [raw.text || "", reading].filter(Boolean).join("\n\n");
    const topic0 = c.topic && c.topic !== "other" ? c.topic : topicOf(text, false);
    const kw = tri(text, topic0);
    let verdict, md = null;

    if (kw.covered) {
      verdict = { kind: "guide", topic: topic0, tier: 0, guideSlug: kw.guideSlug, confidence: 1, reason: "covered by " + (kw.kbEntry || kw.guideSlug) };
    } else {
      if (!(flags.intake || flags.live)) {
        out.skipped++;
        if (!gatedLog.has("intake")) { gatedLog.add("intake"); log("classify: jobs.$support.intake and live are off - cases stay at ingest"); }
        continue;
      }
      const prompt = renderPrompt({
        case_id: c.id, door: c.door, text: '"""' + text.slice(0, 1500).replace(/"""/g, '"') + '"""', reading: reading ? reading.slice(0, 1500) : "none",
        guides: guideLines(), today: now().toLocaleDateString("en-CA"),
      }, kunDir);
      const res = lane("haiku", prompt, { stage: "classify", maxTurns: 3, args: UNTRUSTED_ARGS, cwd: LANE_SANDBOX });
      const v = res.ok ? parseJsonObject(res.text) : null;
      const bad = !res.ok ? "lane failed: " + res.error : validateVerdict(v).error;
      if (bad) {
        c.classifyTries = (c.classifyTries || 0) + 1; c.waitingOn = "human"; c.updatedAt = iso(now());
        m.note = "classify failed (" + bad + "), try " + c.classifyTries + "/" + MAX_TRIES;
        if (c.classifyTries >= MAX_TRIES) m.note += " - gave up, a person decides";
        out.failed++; log("classify: " + c.id + ": " + m.note);
        continue;
      }
      verdict = { ...v, guideSlug: v.guideSlug && guideBySlug(v.guideSlug) ? v.guideSlug : null };
      md = formulaMarkdown(v.formula);
    }

    // ── route: the same steps ingest takes for a triaged WhatsApp case ──
    const change = verdict.kind !== "guide";
    const tier = change ? Math.max(2, verdict.tier) : Math.min(1, verdict.tier);
    const guideSlug = verdict.guideSlug || TOPIC_GUIDE[verdict.topic] || "contact";
    const triRes = { tier, guideSlug, kbEntry: kw.kbEntry || null, covered: !!kw.covered };
    c.kind = verdict.kind; c.topic = verdict.topic;
    applyRoute(c, triRes);
    raw.triage = { tier, guideSlug, covered: !!kw.covered };
    raw.classify = { kind: verdict.kind, confidence: verdict.confidence, reason: verdict.reason, at: iso(now()) };
    delete m.blocked; m.note = "classified " + verdict.kind + " (" + verdict.reason + ")";
    c.updatedAt = iso(now());
    fs.writeFileSync(rawPath(c), JSON.stringify(raw, null, 1) + "\n", { mode: 0o600 });

    let wo = null, bad = [];
    if (md || change) {
      wo = change ? issueFor(c, raw, triRes) : null;
      const tail = wo ? wo.body.split("\n").slice(-2).join("\n") : "";
      if (wo && md) wo.body = md + "\n\n" + tail;
      const sc = scrub(schoolCfg(c.school).schoolId, [md || wo.body, ...(wo ? [wo.title] : [])]);
      bad = (sc.results || []).filter((r) => !r.ok);
      if (md) {
        const pf = path.join(privateDir(c.school, "prompts"), c.id + ".md");
        fs.writeFileSync(pf, md + "\n", { mode: 0o600 });
        c.formulaBlocked = bad.length > 0;
        m.prompt = pf;
      }
    }
    if (wo && c.issue) log("  " + c.id + ": issue #" + c.issue + " exists already - work order not posted again" + (md ? " (formula in " + m.prompt + ")" : ""));
    else if (wo) {
      // Public text from a door, posted to a PUBLIC repo: only for a school whose roster the scrub can check names
      // against. A visitor (no school) or an unconfigured school keeps the work order in the outbox for a person.
      const rostered = hasRoster(c.school, opts.hasRoster);
      if (!rostered) { c.waitingOn = "human"; m.note = (m.note ? m.note + "; " : "") + "work order held: no roster for " + c.school + ", a person posts it"; }
      placeWorkOrder(c, m, wo, bad, { live: flags.post && rostered, log });
    }
    if (wo && change && md && !c.formulaBlocked && (c.issue || m.blocked == null)) {
      const task = verdict.formula.task + " Acceptance: " + verdict.formula.acceptance.join("; ");
      const g = spawn("node", [path.join(kunDir, ".claude/scripts/gabriel.mjs"), "plan", task, "--repo", "hogwarts", "--dry", "--json"], { cwd: kunDir, encoding: "utf8", timeout: 120000 });
      try {
        const j = JSON.parse((g.stdout || "").trim().split("\n").filter(Boolean).pop() || "");
        if (g.status !== 0 || j.ok === false) throw new Error(j.errors?.[0] || "exit " + g.status);
        const id = j.planId || j.id || j.parent || null;
        m.plan = { dry: true, steps: Array.isArray(j.steps) ? j.steps.length : null, id };
        if (id) c.planId = id;
      } catch (e) { m.note += "; gabriel plan failed: " + String(e.message || e).split("\n")[0].slice(0, 120); }
    }

    if (c.inboxId && token) {
      try {
        const body = { id: c.inboxId, status: change ? "change" : "guide", ...(c.issue ? { issueNumber: c.issue } : {}) };
        const p = await f(base + "/api/support/inbox", { method: "PATCH", headers, body: JSON.stringify(body) });
        if (p.ok) out.patched++; else log("classify: PATCH " + c.inboxId + " failed HTTP " + p.status);
      } catch (e) { log("classify: PATCH " + c.inboxId + " failed (" + String(e.message).split("\n")[0] + ")"); }
    }
    out[change ? "change" : "guide"]++; out.cases.push(c.id);
    log("  " + c.id + " [" + c.topic + "] " + verdict.kind + " tier " + c.tier + " -> " + c.stage + (c.formulaBlocked ? " (formula blocked by scrub)" : ""));
    store.updated = iso(now()); writeJson(CASES, store); writeJson(META, meta); // per case: a long run keeps what it finished
  }
  store.updated = iso(now()); writeJson(CASES, store); writeJson(META, meta);
  log("classify: " + out.guide + " guide, " + out.change + " change, " + out.failed + " failed, " + out.skipped + " skipped");
  return out;
}
