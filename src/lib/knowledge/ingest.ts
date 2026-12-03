// The ingest contract for POST /api/machine/knowledge: validation only (the SQL is in store.ts).
import { z } from "zod";

export const MAX_BATCH = 500;
export const MAX_CHUNK_BYTES = 8 * 1024;
export const SCOPES = ["public", "support", "team"] as const;
export type Scope = (typeof SCOPES)[number];

const bytes = (s: string) => new TextEncoder().encode(s).length;
const flat = (max: number) => z.string().max(max).refine((s) => !/[\u0000-\u001f]/.test(s), "control characters");

export const chunkSchema = z.object({
  path: z.string().min(1).max(300),
  url: z.string().max(500).nullish(),
  title: flat(200).pipe(z.string().min(1)),
  heading: flat(200).nullish(),
  // Postgres text cannot hold NUL; a client that sends one is refused rather than failing the whole batch in SQL.
  body: z.string().min(1).refine((s) => !s.includes("\u0000"), "body contains NUL").refine((s) => bytes(s) <= MAX_CHUNK_BYTES, "body over 8 KB"),
  lang: z.enum(["ar", "en"]),
  scope: z.enum(SCOPES),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  ord: z.number().int().min(0).max(100_000).optional(),
});
export type ChunkInput = z.infer<typeof chunkSchema>;

export const ingestSchema = z
  .object({
    source: z.string().regex(/^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/i).max(80),
    chunks: z.array(chunkSchema).max(MAX_BATCH),
    complete: z.boolean(),
    /** On a `complete` request that is the last batch of a larger source: every [path, heading] of the source. */
    keep: z.array(z.tuple([z.string().max(300), z.string().max(200)])).max(20_000).optional(),
  })
  .refine((v) => v.chunks.length > 0 || !v.complete || (v.keep?.length ?? 0) > 0, "a complete request must name the chunks to keep");
export type IngestInput = z.infer<typeof ingestSchema>;

/** Normalise nullable fields to what the table stores: heading "" and url null. */
export const rowOf = (c: ChunkInput, i: number) => ({ ...c, heading: c.heading ?? "", url: c.url ?? null, ord: c.ord ?? i });
