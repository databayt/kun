// TypeScript port of .claude/scripts/lib/public-guard.mjs — may this text go on a PUBLIC GitHub issue?
// The two files are twins: change both together. guard.test.ts carries the same cases as the .mjs self-test.
// The reason never echoes the value: it is masked to its first and last two characters.

export const CRM_ID = /^twenty:[a-z][a-zA-Z]*:[0-9a-f-]{8,}$/;
export const COMMISSION =
  /commission|revenue[\s-]*share|% of (?:the )?(?:first[- ]year )?revenue|عمولة|عمولات|حصة من الإيرادات/i;
const OK_DOMAINS = new Set(["databayt.org", "users.noreply.github.com"]);

const mask = (s: string): string => {
  const v = String(s).trim();
  return v.length <= 6 ? "***" : `${v.slice(0, 2)}…${v.slice(-2)}`;
};

// What is allowed to look like a number or a secret: CRM ids, UUIDs, hashes. Cut out before scanning.
function allowed(text: string): string {
  return text
    .replace(/twenty:[a-z][a-zA-Z]*:[0-9a-f-]{8,}/g, " ")
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      " ",
    )
    .replace(/\b(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/gi, " ");
}

const digits = (s: string): number => s.replace(/\D/g, "").length;

/** null = fine, else one short sentence saying what was found. */
export function refusePublic({
  title = "",
  body = "",
}: { title?: string; body?: string } = {}): string | null {
  const raw = `${title ?? ""}\n${body ?? ""}`;
  const text = allowed(raw);

  // secrets first: the worst leak
  const secretRes = [
    /\bgh[po]_[A-Za-z0-9]{20,}/,
    /\bgithub_pat_[A-Za-z0-9_]{20,}/,
    /\bsk-[A-Za-z0-9_-]{20,}/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /\b\w*(?:_KEY|_TOKEN|_SECRET|PASSWORD)\s*=\s*\S{12,}/i,
  ];
  for (const re of secretRes) {
    const m = re.exec(text);
    if (m)
      return `It looks like a secret or key (${mask(m[0])}); keep it off a public issue.`;
  }

  for (const m of text.matchAll(
    /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g,
  )) {
    if (!OK_DOMAINS.has(m[1].toLowerCase()))
      return `It has an email address (${mask(m[0])}); only databayt.org addresses may be public.`;
  }

  for (const m of text.matchAll(/\+\d[\d\s().-]{6,}\d/g)) {
    if (digits(m[0]) >= 8)
      return `It has a phone number (${mask(m[0])}); name the person by CRM id instead.`;
  }
  const local =
    /(?<![\w.:/#-])(?:\d{9,}|0\d{1,3}[ -]\d{3,4}[ -]\d{3,4})(?![\w])/.exec(
      text,
    );
  if (local)
    return `It has a phone number (${mask(local[0])}); name the person by CRM id instead.`;

  const lines = raw.split("\n");
  if (lines.filter((l) => /^\s*>/.test(l)).length >= 2)
    return "It quotes a chat message (a blockquote); summarise it in your own words.";
  const stamp =
    /^\s*(?:\[\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}[^\]]*\]|\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}\s+-\s)/m;
  if (stamp.test(raw))
    return "It quotes a chat message (a WhatsApp-style timestamp); summarise it in your own words.";

  const c = COMMISSION.exec(raw);
  if (c)
    return `It mentions commission terms ("${mask(c[0])}"); those stay in the private repo.`;
  return null;
}
