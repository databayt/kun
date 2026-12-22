export const meta = {
  name: "textbook-study",
  description:
    "Lesson study pack: from each verified lesson.md write a summary, checked questions, homework and an assignment, then assemble the quizzes, chapter tests and exams. Nothing is kept that a second reader, without the key, does not confirm.",
  whenToUse:
    "Invoked by /textbook study <book>, after `pnpm lessons` has cut the book. Resumable: lessons whose pack is current are skipped.",
  phases: [
    { title: "Prep", detail: "pnpm study prep: which lessons, in which batches; zero judgment" },
    { title: "Write", detail: "sonnet writes from lesson.md only, then repairs what the script drops" },
    { title: "Check", detail: "opus answers blind, compares with the key, corrects the summary; the script settles" },
    { title: "Exams", detail: "pnpm study exams: assembled from the banks by the exam guide's weights" },
    { title: "Summaries", detail: "chapter and book summaries from the lessons' checked summaries, read by a second model" },
  ],
};

// args: "sd/g12/biology" | { book, only: ["c1/l1"], maxBatches, writer, checker, catalog }
const _a = args && typeof args === "object" ? args : typeof args === "string" ? { book: args } : {};
const BOOK = _a.book;
if (!/^[a-z]{2,}\/g\d+\/[a-z0-9-]+$/.test(BOOK || "")) throw new Error("args.book must look like sd/g12/biology");
const ONLY = Array.isArray(_a.only) ? _a.only : null;
const MAX = _a.maxBatches ?? null;
const WRITER = _a.writer || "sonnet";
const CHECKER = _a.checker || "opus";
const CATALOG = _a.catalog || "~/catalog";
const HOUSE =
  `Work in ${CATALOG} (expand ~ to $HOME; run every command from there). Touch only the files named here; never edit lesson.md, never run git. ` +
  "Do not call an advisor or ask a question: decide, write the files, return. ";

const BATCHES = {
  type: "object",
  properties: {
    lessons: { type: "number" },
    batches: {
      type: "array",
      items: {
        type: "object",
        properties: {
          words: { type: "number" },
          lessons: {
            type: "array",
            items: {
              type: "object",
              properties: { key: { type: "string" }, dir: { type: "string" }, target: { type: "number" } },
              required: ["key", "dir", "target"],
            },
          },
        },
        required: ["words", "lessons"],
      },
    },
  },
  required: ["lessons", "batches"],
};
const WRITTEN = {
  type: "object",
  properties: {
    lessons: {
      type: "array",
      items: {
        type: "object",
        properties: { key: { type: "string" }, kept: { type: "number" }, dropped: { type: "number" }, note: { type: "string" } },
        required: ["key", "kept", "dropped"],
      },
    },
  },
  required: ["lessons"],
};
const SETTLED = {
  type: "object",
  properties: {
    lessons: {
      type: "array",
      items: {
        type: "object",
        properties: {
          key: { type: "string" },
          settled: { type: "boolean", description: "the settle command succeeded" },
          questions: { type: "number" },
          refused: { type: "number" },
          summaryFixes: { type: "array", items: { type: "string" }, description: "claims removed or corrected" },
          error: { type: "string" },
        },
        required: ["key", "settled", "questions", "refused", "summaryFixes"],
      },
    },
  },
  required: ["lessons"],
};

phase("Prep");
const prep = await agent(
  `${HOUSE}Run \`pnpm -s study prep ${BOOK}${ONLY ? ` --only ${ONLY.join(",")}` : ""}\` and return its JSON output exactly. If it fails, return lessons: 0 and no batches.`,
  { label: "prep", model: "haiku", effort: "low", schema: BATCHES },
);
if (!prep) return { degraded: true, reason: "prep did not run" };
const relayed = prep.batches.reduce((n, b) => n + b.lessons.length, 0);
if (relayed !== prep.lessons) return { degraded: true, reason: `prep reported ${prep.lessons} lessons, relayed ${relayed}` };
const batches = MAX ? prep.batches.slice(0, MAX) : prep.batches;
if (batches.length < prep.batches.length) log(`${prep.batches.length - batches.length} batches left for the next run (maxBatches ${MAX})`);

const list = (b) => b.lessons.map((l) => `- ${l.key}: folder ${l.dir}, ${l.target} questions`).join("\n");
const writePrompt = (b) =>
  `${HOUSE}Read docs/study.md first and follow it exactly; it is the contract. You write the study pack for these lessons of ${BOOK}:\n${list(b)}\n\n` +
  "For each lesson, one at a time: read its folder's lesson.md in full and brief.json, then write three files in that folder:\n" +
  '1. questions.json: {"questions":[{"type","question","options","answer","explanation","page","quote","difficulty","level"}]}. ' +
  "Start from brief.json's `existing` questions: keep the good ones with their `id`, adding page, quote, difficulty and level; mend a weak one (an mcq with fewer than four options, a catch-all option, a lifted sentence); leave out what the lesson does not support. Then write new ones without an id until the lesson has its number and the levels are near 20/30/40/10. A very short lesson may stop earlier rather than pad. mcq answers equal one option exactly; true_false answers are true or false, not text.\n" +
  "2. summary.md: the summary, no front matter.\n" +
  '3. assignments.json: {"assignments":[{"kind","title","instructions","tasks","minutes","rubric","pages"}]}, one homework and one assignment; tasks and rubric are arrays of strings.\n' +
  `Then run \`pnpm -s study sift ${BOOK} <lesson key>\`. It prints what it dropped and why. Mend questions.json once and run it again. Return each lesson's final kept and dropped counts.`;
const checkPrompt = (b, w) =>
  `${HOUSE}You are the second reader for the study pack of these lessons of ${BOOK}:\n${w.lessons.map((l) => `- ${l.key}: folder ${b.lessons.find((x) => x.key === l.key)?.dir}`).join("\n")}\n\n` +
  "Another model wrote the questions and may be wrong. For each lesson, one at a time, in this order:\n" +
  "1. Read the folder's lesson.md in full, then blind.json. Do NOT open questions.json, kept.json or brief.json: they hold the key.\n" +
  '2. Answer every question from the lesson alone and write answers.json: [{"id","answer"}]. mcq: the option\'s exact text. true_false: true or false. Others: your own short answer. Use null when the lesson does not settle it, or when more than one option is right.\n' +
  `3. Run \`pnpm -s study reveal ${BOOK} <lesson key>\`. It freezes your answers and prints the key.\n` +
  '4. Rewrite answers.json, adding "agrees" to every question: true only if the key is right by the lesson, a full answer, and the question is clear, worth asking and has one right answer. Set false with a short "why" otherwise, also when you reached the key but the question is flawed (gives itself away, tests a trivial detail, two options defensible, wrong Arabic). Be strict: a wrong key in front of a student costs more than a lost question.\n' +
  "5. Read summary.md and assignments.json against the lesson and docs/study.md. Correct the files in place: remove any claim the lesson does not make, restore a main point that is missing, make sure every task can be done at home from this lesson. List each fix in summaryFixes.\n" +
  `6. Run \`pnpm -s study settle ${BOOK} <lesson key>\`. If it refuses, return settled false with its message.\n` +
  "Return one entry per lesson.";

const done = await pipeline(
  batches,
  (b, _x, i) => agent(writePrompt(b), { label: `write ${b.lessons.map((l) => l.key).join(" ")}`, phase: "Write", model: WRITER, effort: "medium", schema: WRITTEN, agentType: "general-purpose" }),
  (w, b) => {
    if (!w || !w.lessons.length) return null;
    return agent(checkPrompt(b, w), { label: `check ${b.lessons.map((l) => l.key).join(" ")}`, phase: "Check", model: CHECKER, effort: "medium", schema: SETTLED, agentType: "general-purpose" }).then((c) => ({ w, c }));
  },
);

const lessons = done.filter(Boolean).flatMap((d) => (d.c ? d.c.lessons : []));
const settled = lessons.filter((l) => l.settled);
const wanted = batches.flatMap((b) => b.lessons.map((l) => l.key));
const failed = wanted.filter((k) => !settled.some((l) => l.key === k));
const out = {
  book: BOOK,
  wanted: wanted.length,
  settled: settled.length,
  failed: failed.map((k) => ({ key: k, error: lessons.find((l) => l.key === k)?.error || "no result" })),
  questions: settled.reduce((n, l) => n + l.questions, 0),
  refused: settled.reduce((n, l) => n + l.refused, 0),
  summaryFixes: settled.flatMap((l) => l.summaryFixes.map((f) => `${l.key}: ${f}`)),
  partial: batches.length < prep.batches.length || !!ONLY,
  degraded: failed.length > 0,
};

if (!out.partial && !out.degraded) {
  phase("Exams");
  out.exams = await agent(
    `${HOUSE}Run \`pnpm -s study exams ${BOOK}\` and return its last line. If it fails, return FAILED and the message.`,
    { label: "exams", phase: "Exams", model: "haiku", effort: "low" },
  );
  if (!out.exams || /FAILED/.test(out.exams)) out.degraded = true;

  phase("Summaries");
  const KEYS = { type: "object", properties: { dir: { type: "string" }, keys: { type: "array", items: { type: "string" } } }, required: ["dir", "keys"] };
  const d = await agent(`${HOUSE}Run \`pnpm -s study digest ${BOOK}\` and return its JSON output exactly.`, { label: "digest", phase: "Summaries", model: "haiku", effort: "low", schema: KEYS });
  if (!d) out.degraded = true;
  else if (d.keys.length) {
    const groups = [];
    for (let i = 0; i < d.keys.length; i += 7) groups.push(d.keys.slice(i, i + 7));
    const read = await pipeline(
      groups,
      (g) =>
        agent(
          `${HOUSE}Read docs/study.md, "Chapter and book summaries" and "Rules for whoever writes". In ${d.dir}, for each of ${g.join(", ")}: read <key>.source.md in full and write the summary to <key>.md. Use nothing but the source. Return DONE.`,
          { label: `write ${g[0]}–${g.at(-1)}`, phase: "Summaries", model: WRITER, effort: "medium", agentType: "general-purpose" },
        ),
      (w, g) =>
        w &&
        agent(
          `${HOUSE}You are the second reader. Read docs/study.md, "Chapter and book summaries". In ${d.dir}, for each of ${g.join(", ")}: compare <key>.md with <key>.source.md. Correct <key>.md in place: remove any claim the source does not make, restore a main point that is missing. Return what you changed, one line each, or NOTHING.`,
          { label: `check ${g[0]}–${g.at(-1)}`, phase: "Summaries", model: CHECKER, effort: "medium", agentType: "general-purpose" },
        ),
    );
    if (read.every(Boolean)) {
      out.summaries = await agent(`${HOUSE}Run \`pnpm -s study digest ${BOOK} --settle\` and return its last line exactly.`, { label: "save", phase: "Summaries", model: "haiku", effort: "low" });
      if (!out.summaries || !/"refused":\[\]/.test(out.summaries)) out.degraded = true;
    } else out.degraded = true; // an unread summary is not saved
  }
}
return out;
