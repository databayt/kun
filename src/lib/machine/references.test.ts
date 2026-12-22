import { describe, expect, it } from "vitest";

import type { ReferenceGroup } from "./contract";
import { PRODUCTS, REFERENCES } from "./references";

const GROUPS: ReferenceGroup[] = ["computer", "agents", "stack", "media", "growth", "support"];

describe("references", () => {
  it("names each repo once, with a reason in both languages", () => {
    const seen = REFERENCES.map((r) => r.repo.toLowerCase());
    expect(new Set(seen).size).toBe(seen.length);
    for (const r of REFERENCES) {
      expect(r.repo).toMatch(/^[\w.-]+\/[\w.-]+$/);
      expect(r.url).toBe(`https://github.com/${r.repo}`);
      expect(r.note.en.trim() && /[\u0600-\u06ff]/.test(r.note.ar), r.repo).toBe(true);
      expect(r.group, r.repo).toBeTruthy();
    }
  });

  it("names each product once, with an https page, both notes and a known shelf", () => {
    expect(new Set(PRODUCTS.map((p) => p.name.toLowerCase())).size).toBe(PRODUCTS.length);
    expect(new Set(PRODUCTS.map((p) => p.url.toLowerCase())).size).toBe(PRODUCTS.length);
    for (const p of PRODUCTS) {
      expect(p.name.trim(), p.url).toBeTruthy();
      expect(new URL(p.url).protocol, p.name).toBe("https:");
      expect(p.note.en.trim() && /[\u0600-\u06ff]/.test(p.note.ar), p.name).toBeTruthy();
      expect(GROUPS, p.name).toContain(p.group);
    }
  });

  it("puts what computer use is built on first", () => {
    expect(REFERENCES[0]?.repo).toBe("walidboulanouar/freefall");
  });
});
