import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
const { keywords, levels, placeNotes, whereLine } = await import("./talk-place");
import type { Hit } from "@/lib/knowledge/store";

describe("keywords (kun#449)", () => {
  it("keeps the words worth searching and lets any of them match", () => {
    expect(keywords("What sprint are we in and what is its goal?")).toBe("sprint or goal");
    expect(keywords("Tell me about the hogwarts admission block")).toBe("hogwarts or admission or block");
  });
  it("drops Arabic filler too", () => {
    expect(keywords("ما هي مهامي في هوجورتس الآن؟")).toBe("مهامي or هوجورتس");
  });
  it("is empty when nothing is worth searching", () => {
    expect(keywords("what is it?")).toBe("");
    expect(keywords("")).toBe("");
  });
  it("keeps at most eight distinct words", () => {
    expect(keywords("alpha beta gamma delta alpha epsilon zeta theta iota kappa lambda").split(" or ")).toHaveLength(8);
  });
});

const hit = (path: string, title = path): Hit => ({ title, heading: "", path, url: null, source: "x/y", scope: "team", excerpt: `about ${title}` });

describe("levels (kun#449)", () => {
  it("goes block, sub-department, repo, department, company", () => {
    const l = levels({ dept: "tech", repo: "hogwarts", sub: "web", block: "admission" });
    expect(l.map((x) => x.label)).toEqual(["block admission", "sub-department web", "repo hogwarts", "department tech", "company"]);
    expect(l[0].under).toContain("hogwarts/%/admission/%");
    expect(l[2].under).toContain("hogwarts/%");
    expect(l.at(-1)?.under).toEqual([]);
  });
  it("is only the company with nothing selected, and escapes LIKE wildcards", () => {
    expect(levels({}).map((x) => x.label)).toEqual(["company"]);
    expect(levels({ repo: "my_repo" })[0].under[0]).toBe("my\\_repo/%");
  });
});

describe("placeNotes (kun#449)", () => {
  const place = { dept: "tech", repo: "hogwarts", block: "admission" };
  it("puts the block's own doc first, then the narrowest hits, and widens only to fill", async () => {
    const out = await placeNotes(
      async ({ query, under }) => {
        if (under[0]?.includes("admission")) return query === "admission" ? [hit("hogwarts/a/admission/README.md", "Admission")] : [hit("hogwarts/a/admission/fees.md", "Admission fees")];
        if (under[0] === "hogwarts/%") return [hit("hogwarts/finance/README.md", "Finance")];
        return [hit("kun/docs/pricing.mdx", "Pricing"), hit("kun/docs/x.mdx", "X")];
      },
      "how much are the fees?",
      place,
    );
    const lines = out?.split("\n") ?? [];
    expect(lines[0]).toMatch(/^\[block admission, what it is\] Admission/);
    expect(lines[1]).toMatch(/^\[block admission\] Admission fees/);
    expect(lines[2]).toMatch(/^\[repo hogwarts\] Finance/);
    expect(lines).toHaveLength(4);
  });
  it("a failing level costs only its own hits", async () => {
    const out = await placeNotes(
      async ({ under }) => {
        if (under.length) throw new Error("db");
        return [hit("kun/docs/pricing.mdx", "Pricing")];
      },
      "pricing",
      place,
    );
    expect(out).toBe("[company] Pricing: about Pricing");
  });
  it("leads with the sub-department's own page when no block is selected", async () => {
    const out = await placeNotes(async ({ query, under }) => (query === "social" && under.some((u) => u.includes("social")) ? [hit("kun/content/docs/social/kun.mdx", "Social")] : []), "what does it do", { dept: "marketing", sub: "social" });
    expect(out).toBe("[sub-department social, what it is] Social: about Social");
  });
  it("says nothing when nothing matched", async () => {
    expect(await placeNotes(async () => [], "pricing", place)).toBeNull();
  });
});

describe("whereLine (kun#449)", () => {
  it("names the selection narrowest first and is empty with none", () => {
    expect(whereLine({ dept: "tech", repo: "hogwarts", block: "admission" })).toContain("the admission block, in the hogwarts repo, in the tech department");
    expect(whereLine({})).toBe("");
  });
});
