// gate.mjs — the script that decides whether a fix may ship. No model has a say here (databayt/kun#373).
// Pure: it is handed facts and answers yes (null), or the first reason why not.

/** Never by an unattended fix, whatever reports.json says. `fence_paths` there widens this list; nothing narrows it. */
export const FENCE = [
  // how it is built, shipped and checked
  "prisma/", "cf/", "scripts/", ".github/", ".claude/", ".husky/", "public/", ".env", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml",
  "next.config", "wrangler.jsonc", "Dockerfile", "vitest.config", "tsconfig", "src/tests/setup", "src/tests/mocks",
  // who may see what
  "src/auth", "auth.ts", "auth.config.ts", "middleware.ts", "proxy.ts", "instrumentation", "src/env", "src/routes.ts", "src/lib/db", "src/lib/report",
  "tenant-context", "/permission", "/rbac", "/session", "/token", "/crypto", "/password",
  // money, and what other systems call
  "/payment", "/billing", "/stripe", "/finance", "/fees", "/invoice", "/webhook", "/cron",
];

function under(file, rule) {
  const f = file.toLowerCase(), r = rule.toLowerCase(), name = f.split("/").pop();
  if (r.startsWith("/")) return f.includes(r); // a folder or file that starts with the word, at any depth
  if (r.endsWith("/")) return f.startsWith(r); // a top folder
  return f.startsWith(r) || name === r || name.startsWith(`${r}.`);
}
/** The first fenced file, or null. */
export const fenced = (files, extra = []) => files.find((f) => [...FENCE, ...extra].some((r) => under(f, r))) ?? null;

/** `git diff --numstat` -> [{file, added, removed}]. A binary file counts as too much. */
export const numstat = (text) =>
  text.split("\n").filter(Boolean).map((l) => {
    const [a, d, ...f] = l.split("\t");
    return { file: f.join("\t"), added: a === "-" ? Infinity : Number(a), removed: d === "-" ? Infinity : Number(d) };
  });

/** Code no small fix needs, and what an injected one would want. Looked for in added lines only. */
const DANGER = [
  [/\bprocess\.env\b/, "reads the environment"],
  [/\bchild_process\b|\bexecSync?\(|\bspawn(?:Sync)?\(/, "starts a program"],
  [/(?:from|require\(|import\(|import)\s*["'](?:node:)?(?:fs|net|tls|dns|http|https|http2|os|vm|worker_threads|child_process|inspector)(?:\/|["'])/, "reaches for files, the network or the system"],
  [/\beval\(|new Function\(/, "runs text as code"],
  [/dangerouslySetInnerHTML/, "writes raw HTML"],
  [/https?:\/\/(?!(?:[\w-]+\.)*(?:balqalam\.com|databayt\.org|nmbdsd\.org)(?![\w.-]))/, "names an outside address"],
  [/\$(?:query|execute)Raw/, "runs raw SQL"],
  [/\bdeleteMany\b/, "deletes many rows"],
  [/@ts-(?:ignore|nocheck|expect-error)|eslint-disable/, "silences a check"],
  [/\b(?:it|test|describe)\.(?:skip|only|todo)\b/, "skips a test"],
];
export function danger(diff) {
  const added = diff.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1));
  for (const [re, why] of DANGER) if (added.some((l) => re.test(l))) return why;
  return null;
}

/** vitest's JSON -> "red" | "green" | why it proves nothing. A missing import or a crash is a broken test, not a bug. */
export function redKind(json) {
  if (!json || !Array.isArray(json.testResults)) return "no result";
  const tests = json.testResults.flatMap((f) => f.assertionResults ?? []);
  if (tests.length === 0) return "the test file did not load";
  const bad = tests.filter((t) => t.status === "failed");
  if (bad.length === 0) return "green";
  const asserts = bad.every((t) => (t.failureMessages ?? []).some((m) => /AssertionError|expect\(|TestingLibraryElementError/.test(m)));
  return asserts ? "red" : "the test crashed before its assertion";
}
export const isGreen = (json) => redKind(json) === "green" && json.success === true;

/**
 * facts: {test, files[{file,added,removed}], diff, before, after, related, types, review, limits{max_files,max_lines}, fence[]}
 * -> null, or why it may not ship.
 */
export function gate(f) {
  const code = f.files.filter((x) => x.file !== f.test);
  const names = code.map((x) => x.file);
  if (code.length === 0) return "it changes no code";
  if (f.files.length === code.length) return "it has no test";
  const stray = names.find((n) => !n.startsWith("src/") || n.startsWith("src/tests/"));
  if (stray) return `it touches ${stray}, outside the app's code`;
  const wall = fenced(names, f.fence);
  if (wall) return `it touches ${wall}, which only a person changes`;
  if (code.length > f.limits.max_files) return `${code.length} files, more than ${f.limits.max_files}`;
  const lines = code.reduce((n, x) => n + x.added + x.removed, 0);
  if (lines > f.limits.max_lines) return `${lines} lines, more than ${f.limits.max_lines}`;
  const bad = danger(f.diff);
  if (bad) return `it ${bad}`;
  if (f.before !== "red") return `its test did not fail before the fix (${f.before})`;
  if (!f.after) return "its test does not pass after the fix";
  if (!f.related) return "it breaks other tests";
  if (!f.types) return "it does not typecheck";
  if (f.review !== "approve") return "the reviewer did not approve it";
  return null;
}
