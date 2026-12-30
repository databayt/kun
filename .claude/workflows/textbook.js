export const meta = {
  name: "textbook",
  description:
    "Textbook harness — transcribe a scanned book by vision, verify it by blind re-reads on text and structure, adjudicate every disagreement against the scan, repair the pages and the contract, persist the measured grade. Never uploads.",
  whenToUse:
    "Invoked by /textbook <book-dir> [--mode full|verify|repair]. The skill invocation is the multi-agent opt-in. One book per run; the benchmark corpus is the textbook-bench workflow. Not for a single page — that is one transcribe agent in-session.",
  phases: [
    {
      title: "Preflight",
      detail:
        "formatter canary through the Write tool (no score can see a formatter) + per-book render kind and reference direction",
    },
    {
      title: "Prepare",
      detail:
        "page renders + the contract templated from structure.json — deterministic scripts, no reading",
    },
    {
      title: "Transcribe",
      detail:
        "8 pages per transcriber, one file per page, one status line back; missing pages retried once; maxPages caps a resumable run",
    },
    {
      title: "Assemble",
      detail:
        "stitch with provenance + reader-grammar lint: coverage, tables without a printed grid, composed captions",
    },
    {
      title: "Verify",
      detail:
        "blind re-read of a random + risk sample; six-axis agreement and failure classes; right-edge crops decide table direction",
    },
    {
      title: "Adjudicate",
      detail:
        "every queued page settled against the scan and native-density crops; mirrored tables reversed; the contract learns the named cases",
    },
    {
      title: "Persist",
      detail:
        "graded front matter + the measured record in textbook-scores.json — the ONLY writing phase for the score",
    },
  ],
};

// args: "<abs book dir>" | { book, mode, pages, maxPages, resume, sample, seed, riskCap, batch, rounds,
//        model, auditModel, adjudicateModel, agentType, adjudicator, audit, date, scripts, scoresPath, furniture,
//        coverage, witnessThreshold }
const _a =
  args && typeof args === "object"
    ? args
    : typeof args === "string"
      ? { book: args }
      : {};
const book = _a.book;
if (!book || !book.startsWith("/"))
  throw new Error(
    'textbook workflow needs args.book — the ABSOLUTE path of a directory holding textbook.pdf, e.g. "/Users/abdout/catalog/.work/sd/g12/biology" (a staged copy — see the textbook skill, \"Where books live\")',
  );
// full | verify (no transcription; verify + adjudicate what is on disk) | repair (adjudicate the saved queue only) |
// settle (a graded book held back by a few open pages: look closer at those pages and nothing else)
const MODE = _a.mode || "full";
const SETTLE = MODE === "settle";
const PAGES = Array.isArray(_a.pages) && _a.pages.length ? _a.pages : null;
const SAMPLE = _a.sample ?? 12; // random pages re-read blind — the headline number
const SEED = _a.seed ?? 7; // deterministic sampling; vary per run via args, never Math.random
const RISK_CAP = _a.riskCap ?? 12; // suspect/illegible/table pages re-read on top of the random sample
// coverage "sample": only the headline sample + risk tail are re-read (pages outside it are unmeasured).
// coverage "full": EVERY page gets an independent witness — the free PDF text layer where it clears the
// page (md-agreement.py --witness textlayer), a blind model read everywhere else — and every non-clean
// page is adjudicated. The headline stays the random sample's seq, so grades remain comparable.
const COVERAGE = _a.coverage === "full" ? "full" : "sample";
const WITNESS_THRESHOLD = _a.witnessThreshold ?? 0.98; // skeleton agreement the text layer needs to clear a page
const BATCH = _a.batch ?? 8; // pages per transcriber — engine.json batch_pages: 12 stalled under the 600s watchdog
// The loop's unit of work. maxPages caps how many NEW pages one run transcribes; resume (on by
// default when maxPages is set) skips pages already on disk, so a book is finished over several
// runs. A run that leaves pages untranscribed stops after Assemble and returns partial: true —
// a book is verified once, whole, never on a fraction.
const MAX_PAGES = Number.isFinite(_a.maxPages) && _a.maxPages > 0 ? _a.maxPages : null;
const RESUME = _a.resume ?? MAX_PAGES !== null;
const ROUNDS = _a.rounds ?? (MODE === "settle" ? 3 : 2); // adjudicate → re-lint → adjudicate the still-suspect, at most this many times
const MODEL = _a.model || null; // the TRANSCRIBER; omit → session model. engine.json textbook.models.transcribe
// The blind audit read and the adjudicator may run on a different model. A second read from a
// DIFFERENT model is a stricter check: two reads by one model share its blind spots, and a shared
// error scores as agreement. (2026-10-10 bench: blind sonnet 96.4 %, blind opus 93.8 % — opus kept
// the edge only on figure labels, so the loop transcribes with sonnet and audits + adjudicates with opus.)
const AUDIT_MODEL = _a.auditModel || MODEL;
const ADJ_MODEL = _a.adjudicateModel || MODEL;
const TRANSCRIBER = _a.agentType || "transcribe"; // kun agent; falls back to general-purpose reading the agent file
const ADJUDICATOR = _a.adjudicator || "adjudicate";
const AUDIT = !!_a.audit; // verify only — measure, queue, never repair, never persist
const DATE = _a.date || null; // ISO date for the record; scripts default to today when absent
const SCRIPTS = _a.scripts || "~/.claude/skills/textbook/scripts";
const SCORES = _a.scoresPath || "~/kun/.claude/memory/textbook-scores.json";
const FURNITURE = _a.furniture || "";

const NOTE_PATHS = "Expand ~ to $HOME. Every path is absolute. ";

// ── Schemas ─────────────────────────────────────────────────────────────────
const PREFLIGHT = {
  type: "object",
  properties: {
    formatterSafe: { type: "boolean" },
    formatterEvidence: { type: "string" },
    kind: { type: "string" },
    renderScale: { type: "number" },
    referenceVerdict: { type: "string" },
    transcribeRefsAs: { type: "string" },
    digitScript: { type: "string" },
  },
  required: ["formatterSafe", "kind", "renderScale", "referenceVerdict", "transcribeRefsAs"],
};

const PREP = {
  type: "object",
  properties: {
    pages: { type: "array", items: { type: "number" } },
    onDisk: { type: "array", items: { type: "number" }, description: "pages with a non-empty pages-md/<N>.md already" },
    contract: { type: "string" },
    lang: { type: "string" },
    bookId: { type: "string" },
    renderWidth: { type: "number" },
    hasStructure: { type: "boolean" },
    notes: { type: "string" },
  },
  required: ["pages", "contract", "lang", "bookId"],
};
const STATUS = {
  type: "object",
  properties: {
    done: { type: "array", items: { type: "number" }, description: "page numbers whose file you wrote" },
    illegible: { type: "array", items: { type: "number" } },
    printedErrors: { type: "array", items: { type: "string" }, description: '"page: what" for apparent errors in the print, transcribed as printed' },
    status: { type: "string", description: "the one status line the contract asks for" },
  },
  required: ["done", "status"],
};
const LINT = {
  type: "object",
  properties: {
    pages: { type: "number" },
    transcribed: { type: "number" },
    missing: { type: "array", items: { type: "number" } },
    blank: { type: "array", items: { type: "number" } },
    tablePages: { type: "array", items: { type: "number" } },
    illegiblePages: { type: "array", items: { type: "number" } },
    suspectPages: { type: "array", items: { type: "number" } },
    suspects: { type: "object" },
    lintPath: { type: "string" },
  },
  required: ["pages", "transcribed", "missing", "tablePages", "illegiblePages", "suspectPages", "lintPath"],
};
const SAMPLED = {
  type: "object",
  properties: {
    random: { type: "array", items: { type: "number" } },
    risk: { type: "array", items: { type: "number" } },
  },
  required: ["random", "risk"],
};
const WITNESSED = {
  type: "object",
  properties: {
    cleared: { type: "array", items: { type: "number" }, description: "pages the text-layer witness cleared" },
    omissionSuspects: { type: "array", items: { type: "number" } },
    wordSuspects: { type: "array", items: { type: "number" }, description: "pages listed in wordcheck.json" },
    blank: { type: "array", items: { type: "number" }, description: "triage blank pages" },
    audited: { type: "array", items: { type: "number" }, description: "pages that already have pages-md-audit/<N>.md" },
    layerHealth: { type: "number" },
  },
  required: ["cleared", "omissionSuspects", "wordSuspects", "blank", "audited"],
};
const CROPPED = {
  type: "object",
  properties: {
    needRead: { type: "array", items: { type: "number" }, description: "table pages whose tables-audit/<N>.right.json does not exist yet" },
  },
  required: ["needRead"],
};
const SCORED = {
  type: "object",
  properties: {
    randomMean: { type: "number" },
    randomN: { type: "number" },
    riskMean: { type: "number", description: "-1 when no risk pages were scored" },
    riskN: { type: "number" },
    meanBow: { type: "number" },
    meanStruct: { type: "number" },
    classes: { type: "object" },
    audited: { type: "array", items: { type: "number" }, description: "every page with a pages-md-audit/<N>.md" },
    queue: {
      type: "array",
      items: {
        type: "object",
        properties: {
          page: { type: "number" },
          classes: { type: "array", items: { type: "string" } },
          primary: { type: "string" },
        },
        required: ["page", "primary"],
      },
    },
    mirrored: { type: "array", items: { type: "number" } },
    unclearDirection: { type: "array", items: { type: "number" } },
    scorePath: { type: "string" },
  },
  required: ["randomMean", "randomN", "queue", "scorePath"],
};
const VERDICT = {
  type: "object",
  properties: {
    page: { type: "number" },
    changed: { type: "boolean" },
    hunks: { type: "number" },
    unresolved: { type: "number", description: "hunks still disputed: a better look could settle them" },
    unreadable: { type: "number", description: "hunks nobody can read even in a high-density crop; marked in the page" },
    classes: { type: "array", items: { type: "string" } },
    printedErrors: { type: "array", items: { type: "string" } },
    observations: { type: "array", items: { type: "string" }, description: "sentences to append verbatim to the contract's observed section" },
    status: { type: "string" },
  },
  required: ["page", "changed", "unresolved", "unreadable", "status"],
};

const OPEN = {
  type: "object",
  properties: {
    open: {
      type: "array",
      items: { type: "object", properties: { page: { type: "number" }, why: { type: "string" } }, required: ["page", "why"] },
      description: "every entry of the script's disputed object",
    },
    audited: { type: "array", items: { type: "number" }, description: "pages that have pages-md-audit/<N>.md" },
  },
  required: ["open", "audited"],
};

// ── Helpers (pure; the sandbox has no filesystem) ───────────────────────────
const chunk = (arr, n) => {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};
const modelOpt = MODEL ? { model: MODEL } : {};
const auditOpt = AUDIT_MODEL ? { model: AUDIT_MODEL } : {};
const adjOpt = ADJ_MODEL ? { model: ADJ_MODEL } : {};

// A kun agent type may not resolve in the session that created it (the registry is read at start).
// Fall back to a general-purpose agent that reads the agent file first — the first vision book was
// transcribed exactly that way — rather than failing the run.
// A general-purpose agent carries tools the typed agents deliberately lack. On 2026-09-11 a
// general-purpose adjudicator reached the right verdict and then stalled for 20 minutes inside
// its own advisor call; the typed `adjudicate` agent (Read/Write/Glob only) finished in six.
const NO_CONSULT =
  "Do NOT call any advisor or consultation tool and do not ask questions — decide from the contract, the image and the crops, write the files, return. ";
const FALLBACK = {
  transcribe: "You are acting as the kun `transcribe` agent: read ~/.claude/agents/transcribe.md FIRST and follow it exactly. " + NO_CONSULT,
  adjudicate: "You are acting as the kun `adjudicate` agent: read ~/.claude/agents/adjudicate.md FIRST and follow it exactly. " + NO_CONSULT,
};
async function typed(prompt, opts, type) {
  try {
    return await agent(prompt, { ...opts, agentType: type });
  } catch (e) {
    log(`agent type "${type}" unavailable (${String(e).slice(0, 80)}) — falling back to general-purpose`);
    return agent((FALLBACK[type] || `Read ~/.claude/agents/${type}.md first and follow it. `) + prompt, {
      ...opts,
      agentType: "general-purpose",
    });
  }
}

const transcribePrompt = (pages, outDir, blind, contract) =>
  (blind
    ? "This is a blind transcription. The image and the contract are your ONLY inputs: do NOT open " +
      `${book}/pages-md/<N>.md, ${book}/pages-md-audit/, ${book}/pages-md-verify/, any gold/ directory or ${book}/textbook.md. ` +
      "The run transcript is scanned afterwards and a read that peeked is discarded as a measurement.\n\n"
    : "") +
  `Read the contract ${contract} first — it is authoritative. Then, for each page N below, IN ORDER: read ${book}/pages/N.webp, ` +
  `write the transcription to ${book}/${outDir}/N.md, move to the next page. One page at a time — never read the whole range ` +
  `before writing anything. Create the directory if it does not exist.\n` +
  `Return done = the page numbers you actually wrote, illegible = the pages carrying the contract's illegible marker, ` +
  `printedErrors = "page: what" for any apparent error in the print (transcribed as printed), status = one line. ` +
  `Never paste transcribed text into your answer — it lives in the files.\n\nPages: ${pages.join(", ")}`;

async function wave(pages, outDir, blind, labelPrefix, phaseName, contract, opt = modelOpt) {
  const groups = chunk(pages, BATCH);
  const results = await pipeline(groups, (g) =>
    typed(
      transcribePrompt(g, outDir, blind, contract),
      { label: `${labelPrefix}:${g[0]}-${g[g.length - 1]}`, phase: phaseName, schema: STATUS, ...opt },
      TRANSCRIBER,
    ),
  );
  const done = new Set();
  const printedErrors = [];
  for (const r of results.filter(Boolean)) {
    (r.done || []).forEach((p) => done.add(p));
    printedErrors.push(...(r.printedErrors || []));
  }
  const dead = results.filter((r) => !r).length;
  if (dead) log(`${labelPrefix}: ${dead} of ${groups.length} transcriber batches returned nothing — their pages will show as missing`);
  return { done, printedErrors, missing: pages.filter((p) => !done.has(p)) };
}

const lintRun = (label) =>
  agent(
    `${NOTE_PATHS}Assemble and lint the book at ${book}. Run exactly:\n` +
      `1. mkdir -p ${book}/pages-md-verify\n` +
      (SETTLE
        ? "2. (skip: textbook.md already carries its grade)\n"
        : `2. python3 ${SCRIPTS}/textbook-assemble.py ${book}   (provenance-only stitch; the grade is added in Persist)\n`) +
      `3. python3 ${SCRIPTS}/md-structure.py lint ${book} --grid --json > ${book}/pages-md-verify/lint.json\n` +
      `Return the fields of lint.json: pages, transcribed, missing, blank, tablePages, illegiblePages, suspectPages, suspects, and lintPath = that file's absolute path. ` +
      `Copy the numbers from the script output; do not read or judge any page content.`,
    { label, phase: "Assemble", model: "sonnet", effort: "low", schema: LINT },
  );

// ── Preflight ───────────────────────────────────────────────────────────────
// Two facts that cost real money when assumed. (a) A formatter hook on Write
// silently rewrites what a transcriber wrote — and because the blind re-read is
// written through the same tool and damaged identically, NO score in this
// pipeline can see it. Only a real Write + byte read-back detects it, so this
// runs as an agent, not a script. (b) Reference direction and render kind are
// per-book facts; carrying another book's answer over reverses every reference.
phase("Preflight");
const pre = await agent(
  `${NOTE_PATHS}Preflight the book at ${book}. Two independent checks.\n\n` +
    `A. FORMATTER CANARY — you must use the Write TOOL, not a shell command (a shell write does ` +
    `not trigger PostToolUse hooks, so it proves nothing). Write this exact content to ` +
    `${book}/pages-md/_preflight_canary.md:\n` +
    "5) خمسة\n9) تسعة\n\n- + موجبة\n\n" +
    `Then read the file back and compare BYTE FOR BYTE. Set formatterSafe=true only if ` +
    `"5)" is still "5)", "9)" is still "9)" (NOT renumbered to 8. or 6.) and "- +" is still ` +
    `"- +" (NOT "- -"). Put what you actually read back in formatterEvidence. Delete the canary.\n\n` +
    `B. BOOK FACTS — run: python3 ${SCRIPTS}/textbook-preflight.py ${book}\n` +
    `Return kind (render.kind), renderScale (render.render_scale_for_small_glyphs), ` +
    `digitScript (digits.script), referenceVerdict (references.verdict) and ` +
    `transcribeRefsAs (references.transcribe_as, or references.how_to_settle when the verdict is unknown).\n` +
    `Do not read or judge any page content.`,
  { label: "preflight", phase: "Preflight", model: "sonnet", effort: "low", schema: PREFLIGHT },
);
if (!pre) throw new Error("preflight returned nothing — refusing to transcribe blind");
if (!pre.formatterSafe)
  throw new Error(
    "PREFLIGHT FAILED: a formatter rewrote the canary, so every page this run writes would be " +
      "silently corrupted and the agreement score could not detect it. Evidence: " +
      (pre.formatterEvidence || "(none)") +
      ". Guard the prettier hook on the path (see gotcha-prettier-hook-corrupts-transcriptions), " +
      "then re-run.",
  );
log(
  `preflight: ${pre.kind} pdf · small-glyph render ${pre.renderScale}x · digits ${pre.digitScript || "?"} · ` +
    `references ${pre.referenceVerdict} → ${pre.transcribeRefsAs}`,
);

// ── Prepare ─────────────────────────────────────────────────────────────────
phase("Prepare");
const prep = await agent(
  `${NOTE_PATHS}Prepare the book at ${book} for vision transcription. Run these deterministic scripts and nothing else:\n` +
    `1. If ${book}/pages/ holds no .webp files: python3 ${SCRIPTS}/textbook-pages.py ${book}\n` +
    `2. If ${book}/pages-md/_CONTRACT.md is missing: python3 ${SCRIPTS}/textbook-contract.py ${book}${FURNITURE ? ` --furniture "${FURNITURE}"` : ""}\n` +
    `3. pages = the numeric stems of ${book}/pages/*.webp, sorted ascending${PAGES ? ` — then keep ONLY these: ${JSON.stringify(PAGES)}` : ""}.\n` +
    `4. bookId = id from ${book}/structure.json (the catalog shape), else dbSlug (pre-catalog), else the directory name; lang = structure.json lang, default "ar".\n` +
    `5. onDisk = the numeric stems of ${book}/pages-md/*.md that are non-empty files (ignore _CONTRACT.md and other non-numeric names).\n` +
    `Return pages, onDisk, contract (absolute path), lang, bookId, renderWidth (1000), hasStructure. Do not read or summarise any page.`,
  { label: "prepare", phase: "Prepare", model: "sonnet", effort: "low", schema: PREP },
);
if (!prep || !Array.isArray(prep.pages) || !prep.pages.length)
  throw new Error("prepare returned no pages — nothing to transcribe or verify");
log(`${prep.bookId}: ${prep.pages.length} pages · mode ${MODE} · contract ${prep.contract}`);

// ── Transcribe (mode full) ──────────────────────────────────────────────────
const printedErrors = [];
let todo = prep.pages;
if (MODE === "full") {
  phase("Transcribe");
  if (RESUME) {
    const have = new Set(prep.onDisk || []);
    todo = prep.pages.filter((p) => !have.has(p));
    log(`resume: ${prep.pages.length - todo.length} pages already on disk, ${todo.length} to go`);
  }
  if (MAX_PAGES !== null) todo = todo.slice(0, MAX_PAGES);
  const w = await wave(todo, "pages-md", false, "transcribe", "Transcribe", prep.contract);
  printedErrors.push(...w.printedErrors);
  log(`transcribed ${w.done.size}/${todo.length} (self-reported); assemble will verify on disk`);
}

// ── Assemble + lint, retry the pages that are really missing ────────────────
phase("Assemble");
let lint = await lintRun("assemble");
if (!lint) throw new Error("assemble/lint returned nothing — cannot verify what is not stitched");
if (MODE === "full" && lint.missing.length) {
  const retry = lint.missing.filter((p) => todo.includes(p));
  if (retry.length) {
    log(`${retry.length} pages missing on disk — retrying once: ${retry.slice(0, 30).join(", ")}${retry.length > 30 ? "…" : ""}`);
    const w = await wave(retry, "pages-md", false, "transcribe-retry", "Transcribe", prep.contract);
    printedErrors.push(...w.printedErrors);
    lint = (await lintRun("assemble-retry")) || lint;
  }
}
log(
  `lint: ${lint.transcribed}/${lint.pages} pages, missing ${lint.missing.length}, tables on ${lint.tablePages.length}, ` +
    `illegible marks on ${lint.illegiblePages.length}, structural suspects ${lint.suspectPages.length}`,
);

// A capped run that left pages for the next one stops here: verifying a fraction of a book would
// sample pages that will never be in the twin, and persist a grade for a book that does not exist.
const remaining = PAGES ? lint.missing.filter((p) => PAGES.includes(p)) : lint.missing;
if (MODE === "full" && MAX_PAGES !== null && remaining.length) {
  log(`partial: ${lint.transcribed}/${lint.pages} pages on disk, ${remaining.length} left for the next run — not verified, not persisted`);
  return {
    book,
    bookId: prep.bookId,
    mode: MODE,
    partial: true,
    pages: lint.pages,
    transcribed: lint.transcribed,
    remaining: remaining.length,
    printedErrors: [...new Set(printedErrors)],
  };
}

// ── Verify ──────────────────────────────────────────────────────────────────
phase("Verify");
let scored = null;
let witnessed = null;
let openWhy = {}; // settle mode: page → why it is still open
let auditedPages = null; // pages that have a second read on disk; null = not known
if (SETTLE) {
  const o = await agent(
    `${NOTE_PATHS}Run: python3 ${SCRIPTS}/textbook-settle.py ${book} --dry-run --json\n` +
      `Return open = one {page, why} per entry of its "disputed" object, and audited = the N of every non-empty ${book}/pages-md-audit/N.md. Do not read page content.`,
    { label: "open-pages", phase: "Verify", model: "sonnet", effort: "low", schema: OPEN },
  );
  if (!o) throw new Error("the open pages could not be read: nothing to settle");
  openWhy = Object.fromEntries(o.open.map((x) => [x.page, x.why]));
  auditedPages = new Set(o.audited);
  scored = { queue: o.open.map((x) => ({ page: x.page, classes: ["disputed"], primary: "disputed" })), mirrored: [] };
  log(`settle: ${o.open.length} open pages: ${o.open.map((x) => x.page).join(", ") || "none"}`);
} else if (MODE !== "repair") {
  const sampled = await agent(
    `${NOTE_PATHS}Run: python3 ${SCRIPTS}/md-agreement.py ${book} --sample ${SAMPLE} --seed ${SEED} --risk-json ${lint.lintPath} --risk-cap ${RISK_CAP} --json\n` +
      `Return its random and risk arrays exactly.${PAGES ? ` Then drop any page not in ${JSON.stringify(PAGES)}.` : ""}`,
    { label: "sample", phase: "Verify", model: "sonnet", effort: "low", schema: SAMPLED },
  );
  if (!sampled) throw new Error("sampling returned nothing");
  let auditPages = [...new Set([...sampled.random, ...sampled.risk])].sort((a, b) => a - b);
  if (COVERAGE === "full") {
    witnessed = await agent(
      `${NOTE_PATHS}Run the free witnesses on the book at ${book}, capturing each JSON output:\n` +
        `1. python3 ${SCRIPTS}/textbook-triage.py ${book} --json   → blank\n` +
        `2. python3 ${SCRIPTS}/md-agreement.py ${book} --witness textlayer --threshold ${WITNESS_THRESHOLD} --out ${book}/pages-md-verify/witness.json --json   → cleared, omissionSuspects, layerHealth\n` +
        `3. ls ${book}/pages-md-audit/ 2>/dev/null   → audited = the N of every non-empty N.md\n` +
        `4. python3 ${SCRIPTS}/textbook-wordcheck.py ${book} --json > ${book}/pages-md-verify/wordcheck.json   → wordSuspects = the keys of "pages", as numbers\n` +
        `Copy the numbers; do not read page content.`,
      { label: "witness", phase: "Verify", model: "sonnet", effort: "low", schema: WITNESSED },
    );
    if (!witnessed) throw new Error("witness step returned nothing — full coverage cannot be claimed");
    const skip = new Set([...witnessed.cleared, ...witnessed.blank, ...witnessed.audited]);
    const all = Array.from({ length: lint.pages }, (_, i) => i + 1).filter((p) => !PAGES || PAGES.includes(p));
    // the random sample is ALWAYS model-read (the headline must not lean on the free witness)
    const randomTodo = sampled.random.filter((p) => !witnessed.audited.includes(p));
    auditPages = [...new Set([...all.filter((p) => !skip.has(p)), ...randomTodo])].sort((a, b) => a - b);
    log(
      `full coverage: ${all.length} pages — text layer cleared ${witnessed.cleared.length} (health ${witnessed.layerHealth ?? "n/a"}), ` +
        `blank ${witnessed.blank.length}, already read ${witnessed.audited.length}, blind re-read now ${auditPages.length}; ` +
        `omission suspects ${witnessed.omissionSuspects.length}, word suspects ${witnessed.wordSuspects.length}`,
    );
  } else log(`blind re-read: ${sampled.random.length} random + ${sampled.risk.length} risk pages`);

  // the audit read and the direction crops are independent — no barrier between them
  const tablePages = PAGES ? lint.tablePages.filter((p) => PAGES.includes(p)) : lint.tablePages;
  await parallel([
    () => wave(auditPages, "pages-md-audit", true, "audit", "Verify", prep.contract, auditOpt),
    async () => {
      if (!tablePages.length) return null;
      const cropped = await agent(
        `${NOTE_PATHS}Run: python3 ${SCRIPTS}/textbook-crop.py right ${book} --pages ${tablePages.join(",")}\n` +
          `Then list which of these pages have NO ${book}/tables-audit/<N>.right.json yet and return them as needRead.`,
        { label: "crops:right", phase: "Verify", model: "sonnet", effort: "low", schema: CROPPED },
      );
      const need = (cropped && cropped.needRead) || [];
      if (!need.length) return null;
      return pipeline(chunk(need, 8), (g) =>
        typed(
          `This is a blind transcription of CROPS. Read ${book}/tables-audit/_TASK.md first and follow it exactly. ` +
            `For each page N in [${g.join(", ")}]: read ${book}/tables-audit/N.right.webp and write ${book}/tables-audit/N.right.json. ` +
            `Do not open any page transcription. Return done = the pages you wrote, status = one line.`,
          { label: `crops:read:${g[0]}-${g[g.length - 1]}`, phase: "Verify", schema: STATUS, ...modelOpt },
          TRANSCRIBER,
        ),
      );
    },
  ]);

  scored = await agent(
    `${NOTE_PATHS}Score the book at ${book}. Run exactly, capturing each JSON output:\n` +
      `1. python3 ${SCRIPTS}/md-agreement.py ${book} --score --pages ${sampled.random.join(",")} --json   → randomMean = meanAgreement, randomN = sampled\n` +
      (sampled.risk.length
        ? `2. python3 ${SCRIPTS}/md-agreement.py ${book} --score --pages ${sampled.risk.join(",")} --json   → riskMean = meanAgreement, riskN = sampled\n`
        : `2. (no risk pages) riskMean = -1, riskN = 0\n`) +
      `3. python3 ${SCRIPTS}/md-agreement.py ${book} --score --json${COVERAGE === "full" ? " --queue-all" : ""} --queue-out ${book}/pages-md-verify/queue.json   → meanBow, meanStruct, classes, queue (page, classes, primary)\n` +
      `4. python3 ${SCRIPTS}/md-table-direction.py ${book}   → mirrored = the page list on the MIRRORED line, unclearDirection = the UNCLEAR pages\n` +
      `5. ls ${book}/pages-md-audit/   → audited = the N of every non-empty N.md\n` +
      `Write the combined object to ${book}/pages-md-verify/score.json and return it with scorePath. Copy numbers; do not read page content.`,
    { label: "score", phase: "Verify", model: "sonnet", effort: "low", schema: SCORED },
  );
  if (!scored) throw new Error("scoring returned nothing — no grade can be persisted");
  auditedPages = scored.audited ? new Set(scored.audited) : null;
  log(
    `agreement ${(scored.randomMean * 100).toFixed(1)}% over ${scored.randomN} random pages` +
      (scored.riskN ? ` · risk tail ${(scored.riskMean * 100).toFixed(1)}% over ${scored.riskN}` : "") +
      ` · classes ${JSON.stringify(scored.classes || {})} · queue ${scored.queue.length} · mirrored ${(scored.mirrored || []).length}`,
  );
} else {
  scored = await agent(
    `${NOTE_PATHS}Read ${book}/pages-md-verify/score.json (written by an earlier verify run) and return it as-is. If it does not exist, return randomMean=-1, randomN=0, queue=[] and scorePath="".`,
    { label: "score:saved", phase: "Verify", model: "sonnet", effort: "low", schema: SCORED },
  );
  if (!scored || !scored.scorePath) throw new Error("repair mode needs a saved pages-md-verify/score.json from a verify run");
}

const pagesWhere = (test) => [...lastVerdict].filter(([, v]) => test(v)).map(([p]) => p);

// ── Adjudicate ──────────────────────────────────────────────────────────────
phase("Adjudicate");
const repaired = [];
const lastVerdict = new Map(); // page → its latest verdict; null = the adjudicator never answered
const observations = [];
let queue = scored.queue.map((q) => ({ page: q.page, classes: q.classes || [q.primary], primary: q.primary }));
// pages where the PDF's own text holds markedly more words than the twin: a second model read can
// share the first one's blind spot, the text layer cannot — they are adjudicated even when both reads agree
for (const p of (witnessed && witnessed.omissionSuspects) || []) {
  const q = queue.find((x) => x.page === p);
  if (q) q.classes.includes("omission") || q.classes.push("omission");
  else queue.push({ page: p, classes: ["omission"], primary: "omission" });
}
// single words both reads got wrong together (biology, 2026-12-23: 24 pages, "تنقب" for the printed "تثقب")
for (const p of (witnessed && witnessed.wordSuspects) || []) {
  const q = queue.find((x) => x.page === p);
  if (q) q.classes.includes("wording") || q.classes.push("wording");
  else queue.push({ page: p, classes: ["wording"], primary: "wording" });
}
if (AUDIT) {
  log(`audit mode — ${queue.length} pages queued, nothing repaired`);
  queue = [];
}
let suspectsLeft = []; // pages the last round edited and the linter still suspects
const cropped = new Set();
for (let round = 1; round <= ROUNDS && queue.length; round++) {
  const cropPages = queue
    .filter((q) => !cropped.has(q.page) && q.classes.some((c) => ["illegible", "structure", "omission", "numeric", "latin", "wording", "disputed"].includes(c)))
    .map((q) => q.page);
  cropPages.forEach((p) => cropped.add(p));
  const all = queue.map((q) => q.page).join(",");
  await agent(
    `${NOTE_PATHS}Run exactly, in this order:\n` +
      (cropPages.length ? `1. python3 ${SCRIPTS}/textbook-crop.py zoom ${book} --pages ${cropPages.join(",")}\n` : "1. (no new page crops)\n") +
      `2. python3 ${SCRIPTS}/textbook-crop.py spots ${book} --pages ${all}   (closer crops of the places the last verdict pointed at)\n` +
      `3. python3 ${SCRIPTS}/textbook-settle.py ${book} --snapshot ${all}   (remembers these pages, so "looked again and left alone" is measured)\n` +
      `Return "ok".`,
    { label: `crops:r${round}`, phase: "Adjudicate", model: "sonnet", effort: "low" },
  );

  const verdicts = await pipeline(queue, (q) =>
    typed(
      `Adjudicate page ${q.page} of the book at ${book}. Read the contract ${prep.contract} first, then the page image ` +
        `${book}/pages/${q.page}.webp, then every crop that exists: ${book}/crops/${q.page}.*.webp and ${book}/tables-audit/${q.page}.right.webp. ` +
        (auditedPages && !auditedPages.has(q.page)
          ? `Read A = ${book}/pages-md/${q.page}.md. This page has NO second read: the PDF's own text cleared it. That is normal, not a dispute. ` +
            `Settle only the points named below, against the print. `
          : `Read A = ${book}/pages-md/${q.page}.md and B = ${book}/pages-md-audit/${q.page}.md, and this page's entry in ${book}/pages-md-verify/queue.json, if it has one ` +
            `(its classes, structMismatches and spans). `) +
        `Disagreement classes: ${q.classes.join(", ")}.\n` +
        (q.again || SETTLE
          ? `This page was judged before: read ${book}/pages-md-verify/${q.page}.json. Settle the hunks it left open${openWhy[q.page] ? ` (${openWhy[q.page]})` : ""}` +
            `${q.lint ? ` and look at what the linter still flags: ${q.lint}; the linter is a guess, the print decides` : ""}. ` +
            `Start with ${book}/crops/${q.page}.spot*.webp when they exist: each is a close crop of a place that verdict asked to see. ` +
            `Keep the settled hunks in the verdict file as they are.\n`
          : "") +
        (witnessed && witnessed.wordSuspects.includes(q.page)
          ? `Also open ${book}/pages-md-verify/wordcheck.json, key "${q.page}": each row is [kind, the PDF's own word, our word]. Both reads may share a slip there, so look ` +
            `each one up in the print, even where A and B agree. The PDF's letters are scrambled and it splits words: a row is a place to look, never the answer.\n`
          : "") +
        `Settle every hunk against the print. Write the repaired page to ${book}/pages-md/${q.page}.md and the verdict file ` +
        `${book}/pages-md-verify/${q.page}.json exactly as the adjudicate agent specifies. A hunk the print cannot settle ` +
        `carries the illegible marker — never a third reading — and is counted as unreadable (ink is there, a crop of that spot was opened, still ` +
        `not legible) or unresolved (anything else); give an unresolved hunk its "spot", so the next look gets a closer crop. ` +
        `changed is true only when YOU edited the page in this pass. Return page, changed, hunks, unreadable, unresolved, classes, printedErrors, observations, status.`,
      { label: `adjudicate:${q.page}`, phase: "Adjudicate", schema: VERDICT, ...adjOpt },
      ADJUDICATOR,
    ),
  );
  for (let i = 0; i < queue.length; i++) {
    const v = verdicts[i];
    if (!v) {
      // a dead adjudicator leaves the page AS IS and flags it — never "verified"
      lastVerdict.set(queue[i].page, null);
      continue;
    }
    lastVerdict.set(queue[i].page, v);
    if (v.changed) repaired.push(v.page);
    observations.push(...(v.observations || []));
    printedErrors.push(...(v.printedErrors || []));
  }

  const obs = [...new Set(observations)];
  await agent(
    `${NOTE_PATHS}Apply the mechanical repairs for round ${round} on ${book}:\n` +
      `1. python3 ${SCRIPTS}/md-table-direction.py ${book} --fix   (reverses ONLY tables the right-edge crops proved mirrored)\n` +
      (obs.length
        ? `2. Append each of these named cases to the contract, one call each: python3 ${SCRIPTS}/textbook-contract.py ${book} --observe "<case>"\n` +
          obs.map((o) => `   - ${o.replace(/"/g, "'")}`).join("\n") + "\n"
        : "2. (no new observations)\n") +
      `Return "ok".`,
    { label: `apply:r${round}`, phase: "Adjudicate", model: "sonnet", effort: "low" },
  );

  const relint = await lintRun(`relint:r${round}`);
  // A page the linter still suspects goes back only when this round edited it: one that was looked at and
  // left alone is settled, because the scan outranks the heuristic.
  const editedNow = new Set(verdicts.filter((v) => v && v.changed).map((v) => v.page));
  const stillSuspect = relint ? relint.suspectPages.filter((p) => editedNow.has(p)) : [];
  const flags = (p) => Object.entries((relint && relint.suspects) || {}).filter(([, ps]) => Array.isArray(ps) && ps.includes(p)).map(([k]) => k).join(", ");
  const open = queue.map((q) => q.page).filter((p) => (lastVerdict.get(p) || {}).unresolved);
  suspectsLeft = stillSuspect;
  openWhy = {};
  queue = [...new Set([...stillSuspect, ...open])].map((p) => ({
    page: p,
    classes: open.includes(p) ? ["disputed"] : ["structure"],
    primary: open.includes(p) ? "disputed" : "structure",
    again: true,
    lint: flags(p),
  }));
  log(`round ${round}: repaired ${repaired.length}, unresolved ${pagesWhere((v) => !v || v.unresolved).length}, unreadable ${pagesWhere((v) => v && v.unreadable && !v.unresolved).length}, still suspect after repair ${stillSuspect.length}`);
  if (relint) lint = relint;
}
if (queue.length) log(`${queue.length} pages remain open after ${ROUNDS} rounds — listed in the result, not hidden`);

// ── Persist ─────────────────────────────────────────────────────────────────
phase("Persist");
if (SETTLE) {
  // The book keeps its grade: only the open pages change state. A page no adjudicator answered stays open.
  const judged = pagesWhere((v) => v).filter((p) => !suspectsLeft.includes(p));
  const left = pagesWhere((v) => !v || v.unresolved);
  if (lastVerdict.size)
    await agent(
      `${NOTE_PATHS}Persist the settled pages of the book at ${book}. Run exactly:\n` +
        `1. python3 ${SCRIPTS}/textbook-settle.py ${book}${judged.length ? ` --judged ${judged.join(",")}` : ""}   (re-stamps textbook.md)\n` +
        `2. python3 ${SCRIPTS}/textbook-bench.py persist --scores ${SCORES} --run-result ${book}/pages-md-verify/run.json --book-id ${prep.bookId}${DATE ? ` --date ${DATE}` : ""}\n` +
        `Return "ok" plus the first line printed by step 1.`,
      { label: "persist:settle", phase: "Persist", model: "sonnet", effort: "low" },
    );
  log(`settle: ${lastVerdict.size - left.length} of ${lastVerdict.size} open pages settled, left ${left.join(", ") || "none"}`);
  return { book, bookId: prep.bookId, mode: MODE, looked: lastVerdict.size, open: left, unreadable: pagesWhere((v) => v && v.unreadable && !v.unresolved), repairedPages: [...new Set(repaired)] };
}
const result = {
  book,
  bookId: prep.bookId,
  mode: MODE,
  model: MODEL || "session",
  auditModel: AUDIT_MODEL || "session",
  adjudicateModel: ADJ_MODEL || "session",
  contract: prep.contract,
  pages: lint.pages,
  transcribed: lint.transcribed,
  missing: lint.missing,
  agreement: scored.randomMean,
  agreementN: scored.randomN,
  riskAgreement: scored.riskN ? scored.riskMean : null,
  riskN: scored.riskN || 0,
  meanBow: scored.meanBow ?? null,
  meanStruct: scored.meanStruct ?? null,
  classes: scored.classes || {},
  queued: scored.queue.length,
  repaired: new Set(repaired).size,
  repairedPages: [...new Set(repaired)],
  unjudged: pagesWhere((v) => !v),
  // textbook-settle.py recomputes these two from the verdict files on disk; they are the run's own view
  unresolved: pagesWhere((v) => !v || v.unresolved),
  unreadable: pagesWhere((v) => v && v.unreadable && !v.unresolved),
  stillSuspect: suspectsLeft,
  mirrored: scored.mirrored || [],
  observations: [...new Set(observations)],
  printedErrors: [...new Set(printedErrors)],
  audit: AUDIT,
  coverage: COVERAGE,
  degraded: lint.missing.length > 0 || scored.randomN < Math.min(SAMPLE, lint.pages),
};
if (COVERAGE === "full") {
  const verified = new Set([...(scored.audited || []), ...((witnessed && witnessed.cleared) || []), ...((witnessed && witnessed.blank) || [])]);
  result.verifiedPages = verified.size;
  result.clearedByTextLayer = ((witnessed && witnessed.cleared) || []).length;
  result.unsettled = new Set([...result.unresolved, ...result.stillSuspect]).size;
  // full coverage is a claim about EVERY page: one unwitnessed page makes it a sampled run again
  if (verified.size < lint.pages) result.degraded = true;
}
const quality = result.agreement >= 0.95 ? "A" : result.agreement >= 0.9 ? "B" : result.agreement >= 0.8 ? "C" : "D";
result.quality = quality;

if (AUDIT) {
  log("audit mode — nothing persisted");
  return result;
}

await agent(
  `${NOTE_PATHS}Persist the run for the book at ${book}. This is the only phase allowed to write the score.\n` +
    `1. Write this JSON verbatim to ${book}/pages-md-verify/run.json:\n${JSON.stringify(result, null, 1)}\n` +
    `2. python3 ${SCRIPTS}/textbook-settle.py ${book}   (sorts open pages into disputed and unreadable from the verdict files, updates run.json, re-assembles textbook.md with the grade)\n` +
    `3. python3 ${SCRIPTS}/textbook-bench.py persist --scores ${SCORES} --run-result ${book}/pages-md-verify/run.json --book-id ${prep.bookId}${DATE ? ` --date ${DATE}` : ""}\n` +
    `4. Verify: python3 -c "import json;json.load(open('${SCORES.replace("~", "$HOME")}'))" and return "ok" plus the scores path.`,
  { label: "persist", phase: "Persist", model: "sonnet", effort: "low" },
);

return result;
