// One line a person writes for one school's first message, and the price that stands in the {price} blank for its country.
// The twins are in hogwarts: src/lib/funnel/personal.ts (priceClause, lineProblem) and scripts/funnel/lib.ts (railOf).
import { z } from "zod";
import { twentyRest, validCompanyId, type Fetch, type TwentyConfig, CrmError } from "./sales";
import { FUNNELS } from "./sales-words-data";

export const MAX_LINE = 160;
export const lineNoteSchema = z.object({ companyId: z.string().refine(validCompanyId), line: z.string().max(2000) });

const MARKETS: Record<string, { perStudentYear: number; currency: { ar: string; en: string } }> = FUNNELS.hogwarts.price.markets;

/** Twin of hogwarts priceClause: "$6.40 per student a year." or "" when the country has no approved price. */
export function priceClause(country: string | null | undefined, lang: "ar" | "en"): string {
  const m = MARKETS[(country ?? "").toLowerCase()];
  if (!m) return "";
  // The approved message says «ريال», not «ريال سعودي».
  if (lang === "ar") return `${m.perStudentYear} ${m.currency.ar.split(" ")[0]} للطالب في السنة.`;
  const amount = m.currency.en === "USD" ? `$${m.perStudentYear.toFixed(2)}` : `${m.perStudentYear} ${m.currency.en}`;
  return `${amount} per student a year.`;
}

/** Twin of hogwarts lineProblem: why this line may not go into a message, or null. */
export function lineProblem(text: string): string | null {
  const s = text.trim();
  if (!s) return null;
  if (/[\r\n]/.test(s)) return "one line only";
  if (s.length > MAX_LINE) return `over ${MAX_LINE} characters`;
  if (/https?:|www\.|[\w-]+\.(com|org|net|io|me|sd|sa|ae|eg|qa)\b/i.test(s)) return "no links";
  if (/[{}]/.test(s)) return "no placeholders";
  if (/[$€£]|\b(SAR|AED|USD|EGP|SDG|QAR)\b|ريال|دولار|درهم|جنيه/i.test(s)) return "no prices";
  return null;
}

/** The recorded country; a +249 or +20 number places a school whose country was never recorded (hogwarts personalOf). */
export function countryOf(country: unknown, phone: unknown): string {
  const c = typeof country === "string" ? country.toUpperCase() : "";
  if (c) return c;
  const latin = (typeof phone === "string" ? phone : "").replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0xf));
  const n = latin.replace(/[^\d+]/g, "").replace(/^00/, "+");
  if (/^\+?249\d{7,}$|^09\d{8}$/.test(n)) return "SD";
  return /^\+?20\d{7,}$/.test(n) ? "EG" : "";
}

async function company(cfg: TwentyConfig, id: string, fetchFn: Fetch) {
  const res = (await twentyRest(cfg, "GET", `companies/${id}`, undefined, fetchFn)) as { data?: { company?: Record<string, unknown> } };
  const c = res?.data?.company;
  if (!c) throw new CrmError("not_found", 404);
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const status = str(c.outreachStatus);
  return {
    line: str(c.openingLine),
    by: str(c.openingLineBy),
    /** The first message has left. */
    locked: status !== "" && status !== "NOT_STARTED",
    country: countryOf(c.country, c.schoolPhone),
  };
}

export async function readLineNote(cfg: TwentyConfig, companyId: string, fetchFn: Fetch = fetch) {
  const { line, by, locked, country } = await company(cfg, companyId, fetchFn);
  return { companyId, line, by, locked, price: { ar: priceClause(country, "ar"), en: priceClause(country, "en") } };
}

export async function writeLineNote(
  cfg: TwentyConfig,
  companyId: string,
  text: string,
  by: string,
  fetchFn: Fetch = fetch,
): Promise<{ ok: true; line: string; by: string } | { ok: false; status: 400 | 409; error: string }> {
  const line = text.trim();
  const why = lineProblem(line);
  if (why) return { ok: false, status: 400, error: why };
  if ((await company(cfg, companyId, fetchFn)).locked) return { ok: false, status: 409, error: "locked" };
  await twentyRest(cfg, "PATCH", `companies/${companyId}`, { openingLine: line, openingLineBy: by }, fetchFn);
  return { ok: true, line, by };
}
