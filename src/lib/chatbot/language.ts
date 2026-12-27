export type ChatLang = "ar" | "en";

const ARABIC = /[\u0600-\u06FF\u0750-\u077F]/g;
const LATIN = /[A-Za-z]/g;

/** The language to answer in: what the person just wrote, by script. No letters ("12") keeps `prev`, the page's locale. */
export function replyLang(text: string, prev: ChatLang): ChatLang {
  const ar = text.match(ARABIC)?.length ?? 0;
  const en = text.match(LATIN)?.length ?? 0;
  if (ar === 0 && en === 0) return prev;
  return ar >= en ? "ar" : "en";
}
