// One Arabic normaliser for the knowledge store: applied to the text before it is uploaded (scripts/knowledge-sync.mjs
// carries an identical copy) and to every search query, so a query matches however the writer spelled the word.
// Strip tashkeel (U+064B-U+065F, U+0670) and tatweel (U+0640), unify the alef forms to bare alef, ى -> ي, ة -> ه.
// Latin text is untouched (the 'simple' tsvector config lowercases it).

const MARKS = /[ً-ٰٟـ]/g;

export function normalizeArabic(text: string): string {
  return text
    .replace(MARKS, "")
    .replace(/[آأإٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
}
