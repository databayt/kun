#!/usr/bin/env node
// learn-prompts.mjs — the prompt learning loop: learn the founder's own vocabulary and routing
// from past prompts, so the Kun app's main gate and the routing hook (resolve.mjs) improve on
// their own. Zero tokens, zero network, plain Node ESM.
//
//   node ~/kun/.claude/scripts/learn-prompts.mjs                 write ~/.kun/gate-vocab.json
//   node ~/kun/.claude/scripts/learn-prompts.mjs --stats         counts + top 20 phrases per department
//   node ~/kun/.claude/scripts/learn-prompts.mjs --dry-run       compute, write nothing
//   node ~/kun/.claude/scripts/learn-prompts.mjs --keep-misroutes  refresh all but the misroute rules (the maintain tick)
//   node ~/kun/.claude/scripts/learn-prompts.mjs --out <p> --history <p> --ledger <p>
//
// Inputs   ~/.claude/history.jsonl                {display, timestamp, project, sessionId}
//          ~/.kun/machine/prompts.jsonl (optional) the app's ledger: {raw, dept, outcome, ts, ...}
//          departments/<d>/pack.json              keywords, items, repos (label a prompt's department)
//          (harvest-transcripts.mjs exports nothing — it is a CLI only — so it is not read here.)
// Output   ~/.kun/gate-vocab.json — a SHARED CONTRACT with the app (version 1):
//          { version, generatedAt, source{history,ledger}, dictionary{typo:fix},
//            phrases[{phrase,dept,weight,count}], misroutes[{phrase,from,to}],
//            intents[{text,dept,count}], hotwords[] }
// Redaction: a prompt that matches a secret pattern is dropped before anything is counted;
// pastedContents is never read; the finished JSON is scanned once more before it is written.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const HOME = os.homedir();
const KUN = process.env.KUN_DIR || path.join(HOME, "kun");
export const DEPTS = ["business", "image", "marketing", "rnd", "sales", "support", "tech", "video"];
const DEFAULTS = {
  history: path.join(HOME, ".claude", "history.jsonl"),
  ledger: path.join(HOME, ".kun", "machine", "prompts.jsonl"),
  out: path.join(HOME, ".kun", "gate-vocab.json"),
};

// ── folding — must match the app's normWord exactly ────────────────────────
// NFC, lowercase, strip diacritics + tatweel, أإآٱ→ا, ة→ه, ى→ي, drop a leading "ال" when length > 4.
const DIACRITICS = /[ً-ٰٟـؐ-ؚ]/g;
export function fold(word) {
  let w = String(word ?? "").normalize("NFC").toLowerCase().replace(DIACRITICS, "");
  w = w.replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
  if (w.length > 4 && w.startsWith("ال")) w = w.slice(2);
  return w;
}
const TOKEN = /[\p{L}\p{N}\p{M}]+/gu;
export function tokenize(text) {
  return (String(text ?? "").match(TOKEN) || []).map(fold).filter(Boolean);
}

// ── stopwords (small, en + ar; folded) ─────────────────────────────────────
const EN_STOP = `a about above after again all also am an and any are as at be because been before being below between both but by
can cannot could did do does doing done down during each few for from further get gets got had has have having he her here hers
him his how i if in into is it its itself just let lets like me more most my no nor not now of off on once only or other our out
over own same she should so some such than that the their them then there these they this those through to too under until up
very was we were what when where which while who whom why will with would you your yours yes ok okay please thanks thank want
need make makes made sure going go know see use using used one two new thing things way really still also even much many
then well lot lots sorry etc via per tell show let's i'm it's don't doesn't didn't can't won't that's there's what's you're
dont doesnt didnt cant wont thats theres whats youre im ive id ill isnt arent wasnt cause maybe actually already always never
something anything everything want wanna gonna try trying let check continue next first last another take put give look
looks look's seems seem right good great nice fine better best bad`.split(/\s+/);
const AR_STOP = `في من على الى إلى الي عن مع هذا هذه ذلك تلك هنا هناك هو هي هم هما انا أنا نحن انت أنت انتم كان كانت يكون تكون ليس لا لم لن
ما ماذا متى اين أين كيف لماذا هل قد كل بعض اي أي او أو ثم لكن بل حتى اذا إذا اذن إذن ان أن إن انه إنه انها إنها الذي التي الذين
فقط جدا جداً مثل غير بعد قبل بين عند عندما حيث لو يا و ف ب ل ك كمان برضو طيب ايوه ايوة لا اه اها خلاص يلا شكرا شكراً
من فضلك لو سمحت عايز عاوز عايزه اريد أريد ابغى ابي ممكن يعني هاد هادا دا ده دي ديه الي اللي ال`.split(/\s+/);
const STOP = new Set([...EN_STOP, ...AR_STOP].map(fold));

// ── redaction ──────────────────────────────────────────────────────────────
const SECRETS = [
  /\bsk-[A-Za-z0-9_-]{8,}/, // sk-… and sk-ant-…
  /\bgh[pousr]_[A-Za-z0-9]{16,}/, // ghp_ gho_ ghu_ ghs_ ghr_
  /\bgithub_pat_[A-Za-z0-9_]{16,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{8,}/,
  /\bAKIA[0-9A-Z]{12,}/,
  /\bAIza[0-9A-Za-z_-]{16,}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/, // JWT
  /postgres(?:ql)?:\/\/[^\s:@/]+:[^\s@]+@/i, // postgres://user:pass@
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)[A-Z0-9_]*\s*[=:]\s*["']?[^\s"']{6,}/, // KEY=value
  /\b(?:password|passwd|pwd|pass)\s*(?:is|:|=|-)\s*\S+/i,
  /\b(?:credentials?|creds?)\s*(?:is|are|:|=|-)\s*\S+/i,
  /\b(?:password|passwd|secret|api[_-]?key|token)\s*[=:]\s*["']?[^\s"']{8,}/i,
];
export const hasSecret = (s) => SECRETS.some((re) => re.test(s));
// light scrub for text that is kept (intents): emails, long opaque runs
export function scrub(s) {
  return String(s)
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "<email>")
    .replace(/https?:\/\/\S+/g, (u) => u.split("?")[0].slice(0, 80))
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "<redacted>")
    .replace(/\s+/g, " ")
    .trim();
}

// ── department labeling ────────────────────────────────────────────────────
// words that say "department" only weakly: skill names that are ordinary English words
const WEAK_ITEMS = new Set(["edit", "record", "draft", "approve", "check", "build", "fix", "test", "ship", "watch", "jobs", "wave", "shoot"]);
export function packWords(pack) {
  const words = new Set();
  const put = (w) => {
    const f = tokenize(w).join(" ");
    if (f && f.length >= 2) words.add(f);
  };
  put(pack.name);
  put(pack.title_ar);
  for (const w of [...(pack.keywords?.en || []), ...(pack.keywords?.ar || [])]) put(w);
  for (const s of pack.subs || []) {
    put(s.name);
    put(s.title_ar);
    for (const w of [...(s.keywords?.en || []), ...(s.keywords?.ar || [])]) put(w);
  }
  for (const it of Array.isArray(pack.items) ? pack.items : []) {
    const n = String(it).split(":").pop();
    if (!WEAK_ITEMS.has(n)) put(n);
  }
  return words;
}
function makeLabeler(packs) {
  const names = Object.keys(packs);
  const words = Object.fromEntries(names.map((d) => [d, packWords(packs[d])]));
  // score(tokens) → {dept: n}; single words via the token set, phrases via the joined text
  const score = (tokens) => {
    const set = new Set(tokens);
    const joined = ` ${tokens.join(" ")} `;
    const out = {};
    for (const d of names) {
      let n = 0;
      for (const w of words[d]) if (w.includes(" ") ? joined.includes(` ${w} `) : set.has(w)) n++;
      if (n) out[d] = n;
    }
    return out;
  };
  return { names, words, score };
}
const best = (obj, tieBreak = []) => {
  let top = null;
  for (const [k, v] of Object.entries(obj)) {
    if (!top || v > top.v || (v === top.v && tieBreak.indexOf(k) !== -1 && (tieBreak.indexOf(top.k) === -1 || tieBreak.indexOf(k) < tieBreak.indexOf(top.k)))) top = { k, v };
  }
  return top;
};

// ── records ────────────────────────────────────────────────────────────────
// A record: { text, ts, project, source: "history"|"ledger", dept?, outcome?, lane?, ... }.
// buildVocab also accepts the raw file shapes ({display,timestamp,project} / {raw,ts,dept,...}).
const PASTE = /\[(?:pasted text|image|pasted image)[^\]]*\]/gi;
function normalize(l) {
  if (!l || typeof l !== "object") return null;
  const ledger = typeof l.raw === "string";
  let text = ledger ? l.raw : l.text ?? l.display;
  if (typeof text !== "string") return null;
  text = text.replace(PASTE, " ").trim();
  // a slash command alone is not a prompt; with arguments, keep the arguments
  if (/^\/[\w:.-]+$/.test(text)) return null;
  text = text.replace(/^\/[\w:.-]+\s+/, "");
  if (text.length > 600) text = text.slice(0, 600);
  // words that are not the person's own: links, emails, file paths
  const tokens = tokenize(text.replace(/https?:\/\/\S+|[\w.+-]+@[\w-]+\.[\w.-]+|\S*[\/\\]\S*/g, " "));
  if (tokens.length < 2) return null;
  if (hasSecret(text) || (ledger && [l.corrected, l.enhanced].some((x) => typeof x === "string" && hasSecret(x)))) return null;
  return {
    text,
    tokens,
    ts: Number(l.ts ?? l.timestamp) || 0,
    project: l.project || null,
    repo: l.repo || (l.project ? path.basename(l.project) : null),
    source: ledger ? "ledger" : "history",
    session: l.sessionId || null,
    dept: ledger ? l.dept || null : null,
    lane: ledger ? l.lane || null : null,
    outcome: ledger ? l.outcome || null : null,
    score: ledger ? l.score : undefined,
    margin: ledger ? l.margin : undefined,
  };
}
export function readJSONL(p) {
  try {
    const out = [];
    for (const line of fs.readFileSync(p, "utf8").split("\n")) {
      if (!line) continue;
      try {
        out.push(JSON.parse(line));
      } catch {}
    }
    return out;
  } catch {
    return [];
  }
}
export function loadPacks(dir = path.join(KUN, "departments")) {
  const packs = {};
  for (const d of DEPTS) {
    try {
      packs[d] = JSON.parse(fs.readFileSync(path.join(dir, d, "pack.json"), "utf8"));
    } catch {}
  }
  return packs;
}

// ── dictionary: token pairs at edit distance 1–2 ───────────────────────────
function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
function deletes(w, depth) {
  const out = new Set([w]);
  let layer = [w];
  for (let d = 0; d < depth; d++) {
    const next = [];
    for (const s of layer) {
      for (let i = 0; i < s.length; i++) {
        const t = s.slice(0, i) + s.slice(i + 1);
        if (!out.has(t)) {
          out.add(t);
          next.push(t);
        }
      }
    }
    layer = next;
  }
  return out;
}
// a real English word is never a typo (macOS ships a word list; without one, only the first-letter rule guards)
let WORDS = null;
function realWord(w) {
  if (WORDS === null) {
    try {
      WORDS = new Set(fs.readFileSync("/usr/share/dict/words", "utf8").toLowerCase().split("\n"));
    } catch {
      WORDS = new Set();
    }
  }
  // The macOS list holds base forms only: "reads", "lanes" and "recorded" are not in it, and each was learned as a typo.
  return WORDS.has(w) || stems(w).some((x) => x.length >= 3 && WORDS.has(x));
}
function stems(w) {
  const out = [];
  if (/s$/.test(w)) out.push(w.slice(0, -1));
  if (/ies$/.test(w)) out.push(`${w.slice(0, -3)}y`);
  for (const end of ["es", "ed", "ing", "er", "ers", "ly"]) {
    if (!w.endsWith(end)) continue;
    const base = w.slice(0, -end.length);
    out.push(base, `${base}e`);
    if (/([a-z])\1$/.test(base)) out.push(base.slice(0, -1));
  }
  return out;
}
const STEM = /(?:ing|ed|es|ly|s|d)$/;
const SUFFIX = ["s", "es", "d", "ed", "ing", "ly", "er"];
const sameStem = (a, b) => SUFFIX.some((x) => a + x === b || b + x === a) || a.replace(STEM, "") === b.replace(STEM, "");
export function buildDictionary(freq, { minFix = 5, ratio = 10, maxTypoFreq = 20, cap = 2000 } = {}) {
  const fixes = [];
  const index = new Map();
  for (const [w, n] of freq) {
    if (w.length < 4 || w.length > 24 || n < minFix || /\d/.test(w)) continue;
    fixes.push(w);
    for (const k of deletes(w, w.length >= 7 ? 2 : 1)) (index.get(k) || index.set(k, []).get(k)).push(w);
  }
  const out = [];
  for (const [t, nt] of freq) {
    if (t.length < 4 || t.length > 24 || nt > maxTypoFreq || /\d/.test(t)) continue;
    let pick = null;
    for (const k of deletes(t, t.length >= 6 ? 2 : 1)) {
      for (const f of index.get(k) || []) {
        if (f === t) continue;
        const nf = freq.get(f);
        if (nf < minFix || nf < ratio * nt) continue;
        const allowed = Math.min(t.length, f.length) >= 7 ? 2 : 1;
        const d = lev(t, f, allowed);
        if (d > allowed || sameStem(t, f) || t[0] !== f[0]) continue;
        if (!pick || d < pick.d || (d === pick.d && nf > pick.nf)) pick = { f, d, nf };
      }
    }
    if (pick && !realWord(t)) out.push([t, pick.f, pick.nf]);
  }
  out.sort((a, b) => b[2] - a[2] || (a[0] < b[0] ? -1 : 1));
  return Object.fromEntries(out.slice(0, cap).map(([t, f]) => [t, f]));
}

// ── the vocabulary ─────────────────────────────────────────────────────────
const phraseKey = (s) => tokenize(s).join(" ");
export function buildVocab(lines, packs, opts = {}) {
  const o = { minPhrase: 3, share: 0.6, phraseCap: 3000, intentCap: 300, hotCap: 200, ...opts };
  const recs = [];
  let nHist = 0;
  let nLedger = 0;
  // Correction lines (the ledger's tag field is `k`, as for finish/synced; `kind` is accepted too):
  //   reject {from,to}  — the person undid an autocorrect: from→to is removed and never learned
  //   edit {heard,sent} — a dictated word was edited before send: seen >= 2 times it becomes heard→sent
  const rejected = new Set();
  const edits = new Map();
  for (const l of lines || []) {
    const tag = l && typeof l === "object" ? l.k ?? l.kind : null;
    if (tag === "reject" && typeof l.from === "string" && typeof l.to === "string") {
      rejected.add(`${phraseKey(l.from)}>${phraseKey(l.to)}`);
    } else if (tag === "edit" && typeof l.heard === "string" && typeof l.sent === "string" && !hasSecret(`${l.heard} ${l.sent}`)) {
      const heard = phraseKey(l.heard);
      const sent = phraseKey(l.sent);
      if (heard && sent && heard !== sent) edits.set(`${heard}>${sent}`, (edits.get(`${heard}>${sent}`) || 0) + 1);
    }
  }
  for (const l of lines || []) {
    const r = normalize(l);
    if (!r) continue;
    recs.push(r);
    if (r.source === "ledger") nLedger++;
    else nHist++;
  }
  recs.sort((a, b) => a.ts - b.ts);
  const lab = makeLabeler(packs || {});
  const depts = lab.names.length ? lab.names : DEPTS;

  // 1. each repo's own department: the single pack that lists it, else the pack whose words co-occur most
  const listed = {};
  for (const d of lab.names) for (const r of packs[d].repos || []) (listed[r] ||= []).push(d);
  const repoHits = {};
  for (const r of recs) {
    if (!r.repo) continue;
    r.kw = lab.score(r.tokens);
    const h = (repoHits[r.repo] ||= {});
    for (const [d, n] of Object.entries(r.kw)) h[d] = (h[d] || 0) + n;
  }
  const repoDept = {};
  for (const [repo, h] of Object.entries(repoHits)) {
    const cands = listed[repo]?.length === 1 ? listed[repo] : null;
    if (cands) {
      repoDept[repo] = cands[0];
      continue;
    }
    // several packs list it (kun, hogwarts, mkan are everywhere): it says nothing — tech, the catch-all
    repoDept[repo] = "tech";
  }
  // a prompt's department: the ledger's own label, else the pack words it says, else its repo's department
  for (const r of recs) {
    r.kw ||= lab.score(r.tokens);
    const top = best(r.kw, ["tech"]);
    r.signal = !!top;
    r.dept = r.dept && depts.includes(r.dept) ? r.dept : top ? top.k : repoDept[r.repo] || "tech";
  }

  // 2. counts: words, then 1–3-grams (once per prompt), per department
  const freq = new Map();
  const grams = new Map(); // phrase → {n, by:{dept:n}}
  const deptTotal = {};
  const isTerm = (t) => t.length >= 3 && t.length <= 20 && !/\d/.test(t) && !STOP.has(t);
  for (const r of recs) {
    deptTotal[r.dept] = (deptTotal[r.dept] || 0) + 1;
    for (const t of r.tokens) freq.set(t, (freq.get(t) || 0) + 1);
    const seen = new Set();
    const tk = r.tokens;
    for (let i = 0; i < tk.length; i++) {
      for (let n = 1; n <= 3 && i + n <= tk.length; n++) {
        if (!isTerm(tk[i]) || !isTerm(tk[i + n - 1])) continue;
        if (n === 3 && STOP.has(tk[i + 1]) && tk[i + 1].length < 3) continue;
        const g = tk.slice(i, i + n).join(" ");
        if (seen.has(g)) continue;
        seen.add(g);
        let e = grams.get(g);
        if (!e) grams.set(g, (e = { n: 0, by: {}, s: r.session, m: false }));
        if (r.session !== e.s) e.m = true; // seen in more than one session
        e.n++;
        e.by[r.dept] = (e.by[r.dept] || 0) + 1;
      }
    }
  }
  const total = recs.length || 1;
  const phrases = [];
  for (const [g, e] of grams) {
    if (e.n < o.minPhrase || !e.m) continue; // one pasted snippet in one session is not vocabulary
    const top = best(e.by, ["tech"]);
    // tech is the catch-all: a lone word counts only when it is one of the pack's own words
    if (top.k === "tech" && !g.includes(" ") && !lab.words.tech?.has(g)) continue;
    const share = top.v / e.n;
    // dominant AND more than the department's own base rate says by chance
    const base = (deptTotal[top.k] || 0) / total;
    if (share < o.share || share < Math.min(0.9, base * 1.15)) continue;
    phrases.push({ phrase: g, dept: top.k, weight: Math.round(Math.log2(1 + e.n) * share * 100) / 100, count: e.n });
  }
  phrases.sort((a, b) => b.weight - a.weight || b.count - a.count || (a.phrase < b.phrase ? -1 : 1));
  phrases.length = Math.min(phrases.length, o.phraseCap);
  const phraseMap = new Map(phrases.map((p) => [p.phrase, p]));

  // 3. misroutes — from the ledger only (history carries no routing label)
  const misroutes = [];
  const led = recs.filter((r) => r.source === "ledger");
  const pickPhrase = (tokens, to) => {
    let bestP = null;
    for (let i = 0; i < tokens.length; i++) {
      for (let n = 3; n >= 1; n--) {
        if (i + n > tokens.length) continue;
        const p = phraseMap.get(tokens.slice(i, i + n).join(" "));
        if (p && p.dept === to && (!bestP || p.weight > bestP.weight)) bestP = p;
      }
    }
    return bestP?.phrase || null;
  };
  const seenMis = new Set();
  const pushMis = (tokens, from, to) => {
    if (!from || !to || from === to) return;
    const phrase = pickPhrase(tokens, to);
    const key = `${phrase}|${from}|${to}`;
    if (!phrase || seenMis.has(key)) return;
    seenMis.add(key);
    misroutes.push({ phrase, from, to });
  };
  const lastByRaw = new Map();
  for (const r of led) {
    const key = r.tokens.join(" ");
    const prev = lastByRaw.get(key);
    if (prev && r.ts - prev.ts <= 10 * 60 * 1000 && prev.dept !== r.dept) pushMis(r.tokens, prev.dept, r.dept);
    lastByRaw.set(key, r);
    if (r.outcome === "fallback") {
      const top = best(r.kw, ["tech"]);
      if (top) pushMis(r.tokens, r.lane || r.dept, top.k);
    }
  }

  // 4. intents: recurring prompts by their first six words
  const groups = new Map();
  for (const r of recs) {
    if (r.tokens.length < 3) continue;
    const key = r.tokens.slice(0, 6).join(" ");
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { n: 0, by: {}, rep: null }));
    g.n++;
    g.by[r.dept] = (g.by[r.dept] || 0) + 1;
    if (!g.rep || (r.text.length < g.rep.length && r.text.length > key.length * 0.6)) g.rep = r.text;
  }
  const intents = [...groups.values()]
    .filter((g) => g.n >= 3 && g.rep)
    .sort((a, b) => b.n - a.n || (a.rep < b.rep ? -1 : 1))
    .slice(0, o.intentCap)
    .map((g) => ({ text: scrub(g.rep).slice(0, 200), dept: best(g.by, ["tech"]).k, count: g.n }));

  // 5. hotwords: repo, skill, agent and pack names the person says; proper nouns; Arabic product words
  const known = new Map(); // folded word → boost
  const boost = (w, b) => {
    for (const t of tokenize(w)) if (isTerm(t) || t.length >= 3) known.set(t, Math.max(known.get(t) || 0, b));
  };
  for (const r of Object.keys(repoHits)) boost(r, 2);
  for (const d of lab.names) for (const w of lab.words[d]) if (!w.includes(" ")) boost(w, 1.6);
  for (const root of [path.join(KUN, ".claude/skills"), path.join(HOME, ".claude/skills")]) {
    try {
      for (const e of fs.readdirSync(root, { withFileTypes: true })) if (e.isDirectory()) boost(e.name, 1.8);
    } catch {}
  }
  const caps = new Map(); // proper-noun evidence: written with a capital away from a sentence start
  for (const r of recs) {
    for (const m of r.text.matchAll(/(?<=[a-z0-9,;:)] )([A-Z][A-Za-z0-9]{2,})/g)) {
      const t = fold(m[1]);
      caps.set(t, (caps.get(t) || 0) + 1);
    }
  }
  const hot = [];
  for (const [t, n] of freq) {
    if (n < 5 || !isTerm(t)) continue;
    let b = known.get(t) || 0;
    if (!b && (caps.get(t) || 0) >= Math.max(3, n * 0.5)) b = 1.5;
    if (!b && /[؀-ۿ]/.test(t) && n >= 8) b = 1;
    if (b) hot.push([t, Math.log2(1 + n) * b]);
  }
  hot.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const hotwords = hot.slice(0, o.hotCap).map(([t]) => t);

  // 6. corrections: rejects win over everything; edits seen twice teach heard→sent and make `sent` a hotword
  const dictionary = buildDictionary(freq);
  for (const [pair, n] of edits) {
    if (n < 2 || rejected.has(pair)) continue;
    const [heard, sent] = pair.split(">");
    dictionary[heard] = sent;
    for (const w of sent.split(" ")) if (w.length >= 2 && !hotwords.includes(w)) hotwords.unshift(w);
  }
  for (const pair of rejected) {
    const [from, to] = pair.split(">");
    if (dictionary[from] === to) delete dictionary[from];
  }

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    source: { history: nHist, ledger: nLedger },
    dictionary,
    phrases,
    misroutes,
    intents,
    hotwords,
  };
}

// belt and braces: nothing secret-shaped leaves in the finished file
export function sanitize(vocab) {
  const clean = (arr, text) => arr.filter((x) => !hasSecret(text(x)));
  return {
    ...vocab,
    dictionary: Object.fromEntries(Object.entries(vocab.dictionary).filter(([k, v]) => !hasSecret(`${k} ${v}`))),
    phrases: clean(vocab.phrases, (p) => p.phrase),
    misroutes: clean(vocab.misroutes, (m) => m.phrase),
    intents: clean(vocab.intents, (i) => i.text),
    hotwords: clean(vocab.hotwords, (w) => w),
  };
}

export function readInputs({ history = DEFAULTS.history, ledger = DEFAULTS.ledger } = {}) {
  return [...readJSONL(history), ...readJSONL(ledger)];
}

// ── CLI ────────────────────────────────────────────────────────────────────
export function keptMisroutes(file) {
  try {
    const cur = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(cur?.misroutes) ? cur.misroutes.filter((m) => m && typeof m.phrase === "string" && m.from && m.to) : [];
  } catch {
    return [];
  }
}

function cli(argv) {
  const flag = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : null);
  const t0 = process.hrtime.bigint();
  const history = flag("--history") || DEFAULTS.history;
  const ledger = flag("--ledger") || DEFAULTS.ledger;
  const out = flag("--out") || process.env.KUN_GATE_VOCAB || DEFAULTS.out;
  const packs = loadPacks();
  const vocab = sanitize(buildVocab(readInputs({ history, ledger }), packs));
  // --keep-misroutes (the maintain tick): phrases, typos and intents refresh, but the misroute rules stay as
  // they are in the current file. A new misroute is a routing decision: improve.mjs files it for a person.
  if (argv.includes("--keep-misroutes")) vocab.misroutes = keptMisroutes(out);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  if (!argv.includes("--dry-run")) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const tmp = `${out}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(vocab, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, out);
  }
  const line = `learn-prompts: ${vocab.source.history} history + ${vocab.source.ledger} ledger prompts → ${vocab.phrases.length} phrases, ${Object.keys(vocab.dictionary).length} typo fixes, ${vocab.misroutes.length} misroutes, ${vocab.intents.length} intents, ${vocab.hotwords.length} hotwords in ${(ms / 1000).toFixed(2)} s${argv.includes("--dry-run") ? " (dry run)" : ` → ${out}`}`;
  console.log(line);
  if (argv.includes("--stats")) {
    const by = {};
    for (const p of vocab.phrases) (by[p.dept] ||= []).push(p);
    for (const d of DEPTS) {
      const list = by[d] || [];
      console.log(`\n${d} (${list.length} phrases)`);
      for (const p of list.slice(0, 20)) console.log(`  ${String(p.weight).padStart(5)}  ×${String(p.count).padEnd(5)} ${p.phrase}`);
    }
    console.log(`\nhotwords: ${vocab.hotwords.slice(0, 40).join(", ")}`);
    console.log(`typo fixes: ${Object.entries(vocab.dictionary).slice(0, 15).map(([k, v]) => `${k}→${v}`).join(", ")}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) cli(process.argv.slice(2));
