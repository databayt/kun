// KnowledgeChunk access: full-text search (generated tsvector column, see the migration), a path read, and the ingest upsert.
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import type { IngestInput } from "./ingest";
import { rowOf } from "./ingest";
import { normalizeArabic } from "./normalize";

export type SearchArea = "docs" | "memory" | "support" | "code";
export const AREAS: readonly SearchArea[] = ["docs", "memory", "support", "code"];
export const EXCERPT = 600;
/** Source filter per area (SQL LIKE). */
const AREA_SOURCE: Record<SearchArea, string> = { docs: "kun/docs%", memory: "kun/memory%", support: "%/support", code: "%/blocks%" };

export interface Hit {
  title: string;
  heading: string;
  path: string;
  url: string | null;
  source: string;
  scope: string;
  excerpt: string;
}

const excerpt = (body: string) => (body.length > EXCERPT ? `${body.slice(0, EXCERPT).trimEnd()}…` : body);
export const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

interface Row {
  title: string;
  heading: string;
  path: string;
  url: string | null;
  source: string;
  scope: string;
  body: string;
}
const toHit = (r: Row): Hit => ({ title: r.title, heading: r.heading, path: r.path, url: r.url, source: r.source, scope: r.scope, excerpt: excerpt(r.body) });

/** Top chunks for a query among the given scopes. FTS first; ILIKE on every term when FTS finds nothing (Arabic prefixes). */
/** `under`: path LIKE patterns, any of which a hit's path must match (callers escape their values with `likeEscape`). */
export async function searchChunks(opts: { query: string; scopes: readonly string[]; area?: SearchArea; under?: readonly string[]; limit: number }): Promise<Hit[]> {
  const q = normalizeArabic(opts.query).trim();
  if (!q || opts.scopes.length === 0) return [];
  const where: Prisma.Sql[] = [Prisma.sql`scope IN (${Prisma.join([...opts.scopes])})`];
  if (opts.area) where.push(Prisma.sql`source LIKE ${AREA_SOURCE[opts.area]}`);
  if (opts.under?.length) where.push(Prisma.sql`(${Prisma.join(opts.under.map((u) => Prisma.sql`path LIKE ${u}`), " OR ")})`);
  const filter = Prisma.join(where, " AND ");
  const fts = await db.$queryRaw<Row[]>(Prisma.sql`
    SELECT title, heading, path, url, source, scope, left(body, ${EXCERPT + 1}) AS body
    FROM "KnowledgeChunk", websearch_to_tsquery('simple', ${q}) AS tq
    WHERE search @@ tq AND ${filter}
    ORDER BY ts_rank(search, tq) DESC, path, ord
    LIMIT ${opts.limit}`);
  if (fts.length) return fts.map(toHit);
  const terms = q.split(/\s+/).filter((t) => t.length >= 2).slice(0, 6);
  if (!terms.length) return [];
  const likes = terms.map((t) => {
    const p = `%${likeEscape(t)}%`;
    return Prisma.sql`(title ILIKE ${p} OR body ILIKE ${p})`;
  });
  const first = `%${likeEscape(terms[0])}%`;
  const rows = await db.$queryRaw<Row[]>(Prisma.sql`
    SELECT title, heading, path, url, source, scope, left(body, ${EXCERPT + 1}) AS body
    FROM "KnowledgeChunk"
    WHERE ${Prisma.join(likes, " AND ")} AND ${filter}
    ORDER BY (title ILIKE ${first}) DESC, "updatedAt" DESC
    LIMIT ${opts.limit}`);
  return rows.map(toHit);
}

export const READ_CAP = 20 * 1024;

/** All chunks of a path joined in order, capped; null when the path has no chunk in the allowed scopes. */
export async function readPath(path: string, scopes: readonly string[]): Promise<{ title: string; url: string | null; text: string; truncated: boolean } | null> {
  const rows = await db.knowledgeChunk.findMany({
    where: { path, scope: { in: [...scopes] } },
    orderBy: [{ ord: "asc" }, { heading: "asc" }],
    select: { title: true, url: true, heading: true, body: true },
  });
  if (!rows.length) return null;
  const full = rows.map((r) => (r.heading ? `## ${r.heading}\n\n${r.body}` : r.body)).join("\n\n");
  const truncated = full.length > READ_CAP;
  return { title: rows[0].title, url: rows[0].url, text: truncated ? full.slice(0, READ_CAP) : full, truncated };
}

/** Upsert the changed chunks in one statement; when `complete`, delete the source's chunks that are not kept. */
export async function ingestChunks(input: IngestInput): Promise<{ changed: number; deleted: number; received: number }> {
  const rows = input.chunks.map(rowOf);
  let changed = 0;
  if (rows.length) {
    changed = await db.$executeRaw`
      INSERT INTO "KnowledgeChunk" AS t (id, source, path, url, title, heading, body, lang, scope, hash, ord, "updatedAt")
      SELECT gen_random_uuid()::text, ${input.source}, v.path, NULLIF(v.url, ''), v.title, v.heading, v.body, v.lang, v.scope, v.hash, v.ord, now()
      FROM unnest(${rows.map((r) => r.path)}::text[], ${rows.map((r) => r.url ?? "")}::text[], ${rows.map((r) => r.title)}::text[], ${rows.map((r) => r.heading)}::text[],
                  ${rows.map((r) => r.body)}::text[], ${rows.map((r) => r.lang)}::text[], ${rows.map((r) => r.scope)}::text[], ${rows.map((r) => r.hash)}::text[], ${rows.map((r) => r.ord)}::int[])
        AS v(path, url, title, heading, body, lang, scope, hash, ord)
      ON CONFLICT (path, heading) DO UPDATE SET
        source = EXCLUDED.source, url = EXCLUDED.url, title = EXCLUDED.title, body = EXCLUDED.body, lang = EXCLUDED.lang,
        scope = EXCLUDED.scope, hash = EXCLUDED.hash, ord = EXCLUDED.ord, "updatedAt" = now()
      WHERE (t.hash, t.source, t.scope, t.title, t.url, t.ord, t.lang)
        IS DISTINCT FROM (EXCLUDED.hash, EXCLUDED.source, EXCLUDED.scope, EXCLUDED.title, EXCLUDED.url, EXCLUDED.ord, EXCLUDED.lang)`;
  }
  let deleted = 0;
  if (input.complete) {
    const keep = [...rows.map((r) => [r.path, r.heading] as const), ...(input.keep ?? []).map(([p, h]) => [p, h] as const)];
    deleted = await db.$executeRaw`
      DELETE FROM "KnowledgeChunk" c
      WHERE c.source = ${input.source}
        AND NOT EXISTS (SELECT 1 FROM unnest(${keep.map((k) => k[0])}::text[], ${keep.map((k) => k[1])}::text[]) AS k(p, h) WHERE k.p = c.path AND k.h = c.heading)`;
  }
  return { changed, deleted, received: rows.length };
}
