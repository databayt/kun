import { describe, expect, it } from "vitest";
import { promptItemSchema } from "./contract";

const base = {
  hash: "a".repeat(64),
  createdAt: "2026-12-04T10:00:00.000Z",
  department: "tech",
  source: "typed",
  raw: "fix the table",
  outcome: "pending",
};

describe("promptItemSchema task fields", () => {
  it("parses an item without the new fields (older Machine builds)", () => {
    expect(promptItemSchema.safeParse(base).success).toBe(true);
  });
  it("parses an item with all six", () => {
    const r = promptItemSchema.safeParse({ ...base, formula: "tech.fix", sub: "web", category: "bug", assumptions: ["a", "b"], repoNamed: "databayt/kun", refined: true });
    expect(r.success).toBe(true);
  });
  it("accepts null strings like the other nullish fields", () => {
    expect(promptItemSchema.safeParse({ ...base, formula: null, sub: null, category: null, repoNamed: null }).success).toBe(true);
  });
  it("rejects 9 assumptions", () => {
    expect(promptItemSchema.safeParse({ ...base, assumptions: Array.from({ length: 9 }, (_, i) => `a${i}`) }).success).toBe(false);
    expect(promptItemSchema.safeParse({ ...base, assumptions: Array.from({ length: 8 }, (_, i) => `a${i}`) }).success).toBe(true);
  });
  it("rejects a 301-char assumption", () => {
    expect(promptItemSchema.safeParse({ ...base, assumptions: ["x".repeat(301)] }).success).toBe(false);
    expect(promptItemSchema.safeParse({ ...base, assumptions: ["x".repeat(300)] }).success).toBe(true);
  });
  it("rejects over-long formula, sub, category", () => {
    expect(promptItemSchema.safeParse({ ...base, formula: "x".repeat(201) }).success).toBe(false);
    expect(promptItemSchema.safeParse({ ...base, sub: "x".repeat(65) }).success).toBe(false);
    expect(promptItemSchema.safeParse({ ...base, category: "x".repeat(65) }).success).toBe(false);
  });
});
