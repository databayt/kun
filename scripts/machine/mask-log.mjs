// Masking for the job log tails that leave the engine Mac (databayt/machine#138). Pure: no I/O, so it is unit-tested
// (mask-log.test.mjs) and sales-sync.mjs imports it. Everything that could identify a person or open an account is replaced
// BEFORE the line is cut to length (a cut must never leave half a token behind).
export const LOG_MAX_LINES = 40;
export const LOG_MAX_CHARS = 200;
const DOTS = "•••";

// A date or a clock time is not a phone number: lift them out, mask, put them back.
const STAMP = /\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?|\d{1,2}:\d{2}(?::\d{2})?/g;

/** One log line with phone numbers, emails and credentials replaced by •••. */
export function maskLine(input) {
  const kept = [];
  let s = String(input).replace(STAMP, (m) => `\u0000${kept.push(m) - 1}\u0000`);
  s = s
    // name=value / "name": "value" for secrets, keeping the name
    .replace(/\b(api[_-]?key|key|token|password|passwd|secret)(["']?\s*[=:]\s*["']?)[^\s"',;&]+/gi, `$1$2${DOTS}`)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, `Bearer ${DOTS}`)
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, DOTS)
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}/g, DOTS)
    .replace(/\bgithub_pat_[A-Za-z0-9_]{16,}/g, DOTS)
    .replace(/\bxox[a-z]-[A-Za-z0-9-]{8,}/g, DOTS)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, `${DOTS}@${DOTS}`)
    // 9 or more digits in one run, spaces or dashes between them allowed, an optional leading +
    .replace(/\+?\d(?:[ -]?\d){8,}/g, DOTS);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)] ?? "");
}

/** The tail pushed to the app: the last 40 lines, masked, each cut to 200 chars; null when there is nothing to show. */
export function buildLog({ path, lines, at }, home = "") {
  if (!Array.isArray(lines)) return null;
  const tail = lines
    .filter((l) => typeof l === "string")
    .slice(-LOG_MAX_LINES)
    .map((l) => maskLine(l).slice(0, LOG_MAX_CHARS));
  const shown = typeof path === "string" ? maskLine(home && path.startsWith(home) ? `~${path.slice(home.length)}` : path).slice(0, 300) : "";
  return { path: shown, at: typeof at === "string" ? at.slice(0, 40) : "", lines: tail };
}
