/**
 * Secret redaction for the prompt hub. Full prompts are stored, secrets never are: the server runs
 * `redact()` on raw and enhanced, then `findSecrets()` on the result — any hit rejects the item.
 *
 * Deliberately NOT redacted: emails and phone numbers. They are business data (leads, schools, sales
 * follow-ups) and the team wants full prompts. Revisit only by a decision, not here.
 *
 * The replacement is "[redacted]". Every pattern skips text that is already "[redacted]", so redact()
 * is idempotent and a redacted prompt passes findSecrets().
 */

const R = "[redacted]";

/**
 * Names that mark an assignment as secret: the generic words, plus the variable names in
 * .claude/scripts/secrets-template.json that the words do not already cover (read at build time of this
 * file, not at runtime — the route runs on a Worker with no filesystem).
 */
const EXTRA_NAMES = ["DATABASE_URL", "DIRECT_URL"];
const NAME_WORDS = ["SECRET", "TOKEN", "PASSWORD", "PASSWD", "API_?KEY", "PRIVATE_?KEY", ...EXTRA_NAMES].join("|");

// name  [quote]? sep  value   — value is "quoted", 'quoted' or a bare run of 6+ non-space chars.
const ASSIGN = new RegExp(
  `(?<![A-Za-z0-9_])([A-Za-z0-9_.-]*(?:${NAME_WORDS})[A-Za-z0-9_.-]*)(["']?\\s*[:=]\\s*)("[^"\\n]+"|'[^'\\n]+'|[^\\s"',;]{6,})`,
  "gi",
);

interface Pattern {
  name: string;
  re: RegExp;
  /** Replacement; defaults to the whole match → "[redacted]". */
  replace?: (match: string, ...groups: string[]) => string;
}

const PATTERNS: Pattern[] = [
  { name: "pem-private-key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|[\s\S]*$)/g },
  { name: "anthropic-key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { name: "openai-key", re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g },
  { name: "github-token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g },
  { name: "slack-token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { name: "aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: "google-api-key", re: /\bAIza[0-9A-Za-z_-]{35}/g },
  { name: "stripe-key", re: /\b[sr]k_live_[0-9A-Za-z]{16,}/g },
  { name: "jwt", re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  {
    name: "database-url-password",
    re: /\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^\s:@/]+:)(?!\[redacted\])([^\s@/]+)(@)/gi,
    replace: (_m, a, _pw, c) => `${a}${R}${c}`,
  },
  {
    name: "secret-assignment",
    re: ASSIGN,
    replace: (m, name, sep, value) => {
      if (value.includes(R)) return m; // already redacted
      if (/^["']?\d+["']?$/.test(value)) return m; // a number (max_tokens: 100000), not a secret
      const q = value[0] === '"' || value[0] === "'" ? value[0] : "";
      return `${name}${sep}${q}${R}${q}`;
    },
  },
];

/** The raw patterns (for callers that only need to test). Stateful `g` flags are safe: all use `.search`/`.replace`. */
export const SECRET_PATTERNS: RegExp[] = PATTERNS.map((p) => p.re);

/** Replace every secret with "[redacted]". `count` = how many replacements were made. */
export function redact(text: string): { text: string; count: number } {
  let out = text;
  let count = 0;
  for (const p of PATTERNS) {
    out = out.replace(p.re, (...args) => {
      const m = args[0] as string;
      const groups = args.slice(1, -2).filter((g) => typeof g === "string") as string[];
      const r = p.replace ? p.replace(m, ...groups) : R;
      if (r !== m) count++;
      return r;
    });
  }
  return { text: out, count };
}

/** Names of the patterns that still match `text` (empty = clean). Run on already-redacted text as the final gate. */
export function findSecrets(text: string): string[] {
  const hits: string[] = [];
  for (const p of PATTERNS) {
    const re = new RegExp(p.re.source, p.re.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0] === "") re.lastIndex++;
      // a replacement-aware pattern is a hit only when redacting would change the match
      if (!p.replace || p.replace(m[0], ...(m.slice(1) as string[])) !== m[0]) {
        hits.push(p.name);
        break;
      }
    }
  }
  return hits;
}
