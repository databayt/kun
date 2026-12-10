// Arabic-aware text folding shared by the support search functions (same folds as hogwarts' chatbot/support.ts).
const TASHKEEL = /[ً-ْٰـ]/g;
const AR_DIGITS = /[٠-٩]/g;
const FA_DIGITS = /[۰-۹]/g;

/** ٠-٩ and ۰-۹ → 0-9. */
export const asciiDigits = (s: string): string =>
  s.replace(AR_DIGITS, (c) => String(c.charCodeAt(0) - 0x0660)).replace(FA_DIGITS, (c) => String(c.charCodeAt(0) - 0x06f0));

/** Lower-case; strip tashkeel + tatweel; fold alef forms, taa marbuta → haa, alef maqsura → yaa; punctuation → space. */
export function normalize(text: string): string {
  return asciiDigits(text)
    .toLowerCase()
    .replace(TASHKEEL, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP = new Set(
  ("how what when where which who why can could would should does did the and for with you your this that these those there then after before about from into have has had are was were will not please help want need get make know tell show some any all " +
    "كيف ماذا متي اين هل لماذا ممكن اريد ابي ابغي عايز اعرف عندي لدي من الي علي في عن مع هذا هذه").split(" "),
);

/** A light stem: drop the article and a one-letter conjunction/preposition. */
export function stem(w: string): string {
  let s = w;
  if (/^(وال|بال|لل|فال|كال)/.test(s) && s.length > 5) s = s.replace(/^(وال|بال|فال|كال)/, "");
  else if (s.startsWith("ال") && s.length > 4) s = s.slice(2);
  else if (/^[وبلفك]/.test(s) && s.length > 4) s = s.slice(1);
  return s;
}

/** Search terms: normalized words of 3+ chars, no stop words, stemmed. */
export const terms = (text: string): string[] =>
  normalize(text)
    .split(" ")
    .filter((w) => w.length >= 3 && !STOP.has(w))
    .map(stem);

/** How many of `q` appear in the haystack's term set (exact stem match, or a 4+ char prefix relation). */
export function overlap(q: string[], hay: Set<string>): number {
  let n = 0;
  for (const t of q) {
    if (hay.has(t)) n++;
    else if (t.length >= 4) for (const h of hay) if (h.length >= 4 && (h.startsWith(t) || t.startsWith(h))) { n += 0.5; break; }
  }
  return n;
}
