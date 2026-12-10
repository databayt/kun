// The support knowledge, searched over JSON bundled at build time (no fs, so it runs on Workers).
// The data is written by scripts/support/sync-mcp-data.mjs from the hogwarts checkout.
import codeIndexJson from "./data/code-index.json";
import kbJson from "./data/kb.json";
import routesJson from "./data/routes.json";
import videosJson from "./data/videos.json";
import { normalize, overlap, terms } from "./normalize";

export type Lang = "ar" | "en";
interface Bi { ar: string; en: string }
interface Guide { slug: string; title: Bi; summary: Bi; answer: Bi; keywords: string[]; roles: string[]; flow: string | null; guide: string | null; routes: string[]; sales: boolean }
interface RouteRow { slug: string; routes?: string[]; roles?: string[]; title: Bi }
interface CodeRow { kind: "page" | "label" | "action"; route: string; label_ar: string; label_en: string }
export interface VideoRow { id: string; flow: string; variant: string; lang: Lang; title: Bi; url: string; poster: string | null; duration: number; width: number; height: number; captions: { lang: string; url: string }[] }

const GUIDES = kbJson as Guide[];
const ROUTES = routesJson as RouteRow[];
const CODE = codeIndexJson as CodeRow[];
const VIDEOS = videosJson as VideoRow[];

const MAX = 5;
const trim = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);

const guideIndex = GUIDES.filter((g) => !g.sales).map((g) => ({
  g,
  phrases: g.keywords.map(normalize).filter(Boolean),
  terms: new Set(terms([g.slug.replace(/-/g, " "), g.title.ar, g.title.en, g.summary.ar, g.summary.en].join(" "))),
}));

/** Guides ranked for a question (Arabic or English): keyword phrases weigh most, title/summary term overlap breaks ties. */
export function searchKb(query: string, lang: Lang = "ar") {
  const q = normalize(query);
  const qt = terms(query);
  if (!qt.length && !q) return [];
  return guideIndex
    .map(({ g, phrases, terms: ht }) => {
      let phrase = 0;
      for (const p of phrases) if (p && (` ${q} `.includes(` ${p} `) || (p.length >= 5 && q.includes(p)))) phrase = Math.max(phrase, 2 + p.split(" ").length);
      const t = overlap(qt, ht);
      return { g, score: phrase * 3 + t };
    })
    .filter((s) => s.score >= 1.5)
    .sort((a, b) => b.score - a.score || a.g.slug.localeCompare(b.g.slug))
    .slice(0, MAX)
    .map(({ g, score }) => ({ slug: g.slug, title: g.title[lang], summary: g.summary[lang], answer: trim(g.answer[lang], 1500), routes: g.routes, flow: g.flow, roles: g.roles, score: Math.round(score * 10) / 10 }));
}

const rank = <T>(query: string, rows: T[], text: (r: T) => string): T[] => {
  const q = terms(query);
  if (!q.length) return [];
  return rows
    .map((r, i) => ({ r, i, s: overlap(q, new Set(terms(text(r)))) }))
    .filter((x) => x.s >= 1)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.r);
};

/** Which page does something ("where do I add a student?"). Guides' routes first, then the product's page/menu index. */
export function findRoute(query: string) {
  const fromGuides = rank(query, ROUTES.filter((r) => r.routes?.length), (r) => `${r.title.ar} ${r.title.en} ${r.slug.replace(/-/g, " ")}`).map((r) => ({ label_ar: r.title.ar, label_en: r.title.en, path: r.routes![0] }));
  const fromIndex = rank(query, CODE.filter((e) => e.kind !== "page" || !e.route.includes(":")), (e) => `${e.label_ar} ${e.label_en}`).map((e) => ({ label_ar: e.label_ar, label_en: e.label_en, path: e.route }));
  const seen = new Set<string>();
  return [...fromGuides, ...fromIndex].filter((r) => !seen.has(r.path) && seen.add(r.path)).slice(0, MAX);
}

/** The product map: pages, menu labels and actions by name. Names and routes only, never source text. */
export function searchCode(query: string) {
  return rank(query, CODE, (e) => `${e.label_ar} ${e.label_en} ${e.route.replace(/[/:-]/g, " ")}`)
    .slice(0, MAX)
    .map((e) => ({ kind: e.kind, route: e.route, label_ar: e.label_ar, label_en: e.label_en }));
}

const variantRank = (v: VideoRow) => (v.variant === "video" ? 0 : v.variant === "reel" ? 2 : 1);

/** A tutorial video by flow slug / guide slug / free text. Language first, Arabic as the fallback. */
export function getVideo(slugOrQuery: string, lang: Lang = "ar") {
  const key = slugOrQuery.trim().toLowerCase();
  let flows: string[] = [];
  const guide = GUIDES.find((g) => g.slug === key);
  if (VIDEOS.some((v) => v.flow === key)) flows = [key];
  else if (guide?.flow && VIDEOS.some((v) => v.flow === guide.flow)) flows = [guide.flow];
  else {
    const byGuide = searchKb(slugOrQuery, lang).map((g) => g.flow).filter((f): f is string => !!f && VIDEOS.some((v) => v.flow === f));
    const byTitle = rank(slugOrQuery, VIDEOS, (v) => `${v.flow.replace(/-/g, " ")} ${v.title.ar} ${v.title.en}`).map((v) => v.flow);
    flows = [...new Set([...byGuide, ...byTitle])];
  }
  const flow = flows[0];
  if (!flow) return [];
  const rows = VIDEOS.filter((v) => v.flow === flow);
  const langs: Lang[] = lang === "en" ? ["en", "ar"] : ["ar"];
  for (const l of langs) {
    const hit = rows.filter((v) => v.lang === l).sort((a, b) => variantRank(a) - variantRank(b));
    if (hit.length) return hit.slice(0, 3).map(({ id, flow: f, variant, lang: vl, title, url, poster, duration, captions }) => ({ id, flow: f, variant, lang: vl, title: title[lang], url, poster, duration, captions }));
  }
  return [];
}
