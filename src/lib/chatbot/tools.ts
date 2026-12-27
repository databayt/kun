import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { Hit } from "@/lib/knowledge/store";

/** The one scope the assistant reads, for everyone: `team` holds private memory and `support` holds schools' answers. */
export const CHAT_SCOPES = ["public"] as const;

export const CHAT_TOOLS: Anthropic.Tool[] = [
  {
    name: "search_docs",
    description: "Search Kun's public docs. Returns the best passages with their page title, path and an excerpt.",
    input_schema: { type: "object", properties: { query: { type: "string", description: "One to three key words, in English" } }, required: ["query"] },
  },
  {
    name: "read_doc",
    description: "Read one docs page in full, by its path (/en/docs/...).",
    input_schema: { type: "object", properties: { path: { type: "string", description: "The path a search returned" } }, required: ["path"] },
  },
];

const ROOT = "kun/content/docs/";
/** Enough of a page to answer from; the whole 20 KB would be paid again on every later call of the turn. */
const PAGE_CAP = 12_000;

/** kun/content/docs/x.mdx -> /en/docs/x. Docs are served under /en only (an Arabic twin is the page x.ar), so the stored url is not used. */
export function docHref(path: string): string | null {
  if (!path.startsWith(ROOT) || !path.endsWith(".mdx")) return null;
  const slug = path.slice(ROOT.length, -4).replace(/(^|\/)index$/, "");
  return slug ? `/en/docs/${slug}` : "/en/docs";
}

/** /en/docs/x -> the stored paths it may be (a folder's page is x/index). Null for anything that is not a docs path. */
export function docPaths(href: string): string[] | null {
  const m = /^(?:https:\/\/kun\.databayt\.org)?\/(?:en|ar)\/docs(?:\/([\w./-]*))?$/.exec(href.trim());
  if (!m || m[1]?.includes("..")) return null;
  const slug = (m[1] ?? "").replace(/\/+$/, "");
  return slug ? [`${ROOT}${slug}.mdx`, `${ROOT}${slug}/index.mdx`] : [`${ROOT}index.mdx`];
}

export interface Knowledge {
  search: (opts: { query: string; scopes: readonly string[]; area: "docs"; limit: number }) => Promise<Hit[]>;
  read: (path: string, scopes: readonly string[]) => Promise<{ title: string; text: string; truncated: boolean } | null>;
}

export async function runTool(k: Knowledge, name: string, input: unknown): Promise<unknown> {
  if (name === "search_docs") {
    const { query } = z.object({ query: z.string().trim().min(1).max(200) }).parse(input);
    const hits = await k.search({ query, scopes: CHAT_SCOPES, area: "docs", limit: 6 });
    const results = hits.flatMap((h) => {
      const path = docHref(h.path);
      return path ? [{ title: h.title, heading: h.heading, path, excerpt: h.excerpt }] : [];
    });
    return results.length ? { results } : { results, note: "Nothing matched. Try fewer or other words." };
  }
  if (name === "read_doc") {
    const { path } = z.object({ path: z.string().max(300) }).parse(input);
    for (const p of docPaths(path) ?? []) {
      const doc = await k.read(p, CHAT_SCOPES);
      if (doc) return { title: doc.title, path: docHref(p), text: doc.text.slice(0, PAGE_CAP), truncated: doc.truncated || doc.text.length > PAGE_CAP };
    }
    return { error: "No such page." };
  }
  throw new Error("unknown tool");
}
