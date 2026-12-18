import { describe, expect, it } from "vitest";

import { REFERENCES } from "./references";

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

  it("puts what computer use is built on first", () => {
    expect(REFERENCES[0]?.repo).toBe("walidboulanouar/freefall");
  });
});
