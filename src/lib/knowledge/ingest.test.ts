import { describe, expect, it } from "vitest";
import { MAX_BATCH, MAX_CHUNK_BYTES, ingestSchema, rowOf } from "./ingest";

const hash = "a".repeat(64);
const chunk = { path: "content/docs/x.mdx", title: "X", body: "hello", lang: "en", scope: "public", hash };
const ok = { source: "kun/docs", chunks: [chunk], complete: true };

describe("ingestSchema", () => {
  it("accepts a valid payload; heading and url are optional", () => {
    expect(ingestSchema.safeParse(ok).success).toBe(true);
    expect(ingestSchema.safeParse({ ...ok, chunks: [{ ...chunk, heading: "Intro", url: "https://kun.databayt.org/en/docs/x" }] }).success).toBe(true);
  });
  it("rejects bad source, scope, lang and hash", () => {
    expect(ingestSchema.safeParse({ ...ok, source: "docs" }).success).toBe(false);
    expect(ingestSchema.safeParse({ ...ok, chunks: [{ ...chunk, scope: "secret" }] }).success).toBe(false);
    expect(ingestSchema.safeParse({ ...ok, chunks: [{ ...chunk, lang: "fr" }] }).success).toBe(false);
    expect(ingestSchema.safeParse({ ...ok, chunks: [{ ...chunk, hash: "xyz" }] }).success).toBe(false);
  });
  it("caps a batch at 500 chunks and a chunk at 8 KB (bytes, not characters)", () => {
    const many = Array.from({ length: MAX_BATCH + 1 }, () => chunk);
    expect(ingestSchema.safeParse({ ...ok, chunks: many }).success).toBe(false);
    expect(ingestSchema.safeParse({ ...ok, chunks: many.slice(0, MAX_BATCH) }).success).toBe(true);
    expect(ingestSchema.safeParse({ ...ok, chunks: [{ ...chunk, body: "b".repeat(MAX_CHUNK_BYTES) }] }).success).toBe(true);
    expect(ingestSchema.safeParse({ ...ok, chunks: [{ ...chunk, body: "b".repeat(MAX_CHUNK_BYTES + 1) }] }).success).toBe(false);
    // 5,000 Arabic letters = 10,000 bytes
    expect(ingestSchema.safeParse({ ...ok, chunks: [{ ...chunk, body: "ب".repeat(5000) }] }).success).toBe(false);
  });
  it("refuses a complete request that would delete the whole source", () => {
    expect(ingestSchema.safeParse({ ...ok, chunks: [] }).success).toBe(false);
    expect(ingestSchema.safeParse({ ...ok, chunks: [], keep: [["a", ""]] }).success).toBe(true);
    expect(ingestSchema.safeParse({ ...ok, chunks: [], complete: false }).success).toBe(true);
  });
  it("rowOf fills heading, url and order", () => {
    const r = rowOf(ingestSchema.parse(ok).chunks[0], 3);
    expect(r).toMatchObject({ heading: "", url: null, ord: 3 });
  });
});
