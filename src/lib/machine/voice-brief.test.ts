import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/knowledge/store", () => ({ searchChunks: vi.fn(), AREAS: [] }));
vi.mock("./views", () => ({ loadTasks: vi.fn(), loadTeam: vi.fn(), isViewError: () => false }));

import type { Hit } from "@/lib/knowledge/store";
import { BRIEF_CAP, buildVoiceBrief, scrubPersonal, scrubSection, unlink, unref, voiceTasks } from "./voice-brief";
import type { VoiceBriefDeps } from "./voice-brief";

const hit = (n: number, extra = ""): Hit => ({ title: `Doc ${n}`, heading: `H${n}`, path: `p${n}.md`, url: null, source: "kun/docs", scope: "public", excerpt: `excerpt ${n} ${extra}` });
function deps(over: Partial<VoiceBriefDeps> = {}): VoiceBriefDeps {
  return {
    companyState: async () => "Sprint 4 goal\n- one",
    tasks: async () => "- t1 task",
    online: async () => "- abdout online",
    search: async (q) => [hit(q.length), hit(1)],
    ...over,
  };
}
const input = { login: "abdout", lang: "en", size: "full" } as const;
const order = (s: string[]) => s.join("|");

describe("buildVoiceBrief", () => {
  it("emits the sections in order with plain heading lines", async () => {
    const r = await buildVoiceBrief(deps(), { ...input, dept: "tech", repo: "kun" });
    expect(order(r.sections)).toBe("Who you are|Company now|Your tasks|Who is online|Knowledge");
    expect(r.brief.indexOf("Who you are")).toBeLessThan(r.brief.indexOf("Company now"));
    expect(r.brief.indexOf("Your tasks")).toBeLessThan(r.brief.indexOf("Knowledge"));
  });
  it("searches only the picked department and repo, the product notes only with no pick", async () => {
    const asked = async (pick: { dept?: "sales"; repo?: string }) => {
      const queries: string[] = [];
      await buildVoiceBrief(deps({ search: async (q) => (queries.push(q), []) }), { ...input, ...pick });
      return queries;
    };
    expect(await asked({ dept: "sales", repo: "hogwarts" })).toEqual(["sales", "hogwarts"]);
    expect(await asked({ dept: "sales" })).toEqual(["sales"]);
    expect(await asked({})).toEqual(["kun machine app databayt products"]);
  });
  it("dedupes knowledge hits by path and heading", async () => {
    const r = await buildVoiceBrief(deps({ search: async () => [hit(1), hit(1)] }), { ...input, dept: "tech", repo: "kun" });
    expect(r.brief.match(/excerpt 1/g)?.length).toBe(1);
  });
  it("a throwing dep skips its section and never throws", async () => {
    const r = await buildVoiceBrief(deps({ tasks: async () => { throw new Error("db down"); }, search: async () => { throw new Error("x"); } }), input);
    expect(order(r.sections)).toBe("Who you are|Company now|Who is online");
  });
  it("empty output skips a section", async () => {
    const r = await buildVoiceBrief(deps({ online: async () => "  " }), input);
    expect(r.sections).not.toContain("Who is online");
  });
  it("caps full and short, dropping knowledge, then online, then tasks, never mid-line", async () => {
    const big = "word ".repeat(100);
    const many = Array.from({ length: 200 }, (_, i) => hit(i, big));
    const d = deps({ search: async () => many, online: async () => "- x ".repeat(2000), tasks: async () => `- ${"t ".repeat(2000)}` });
    const full = await buildVoiceBrief(d, { ...input, dept: "tech" });
    expect(new TextEncoder().encode(full.brief).length).toBeLessThanOrEqual(BRIEF_CAP.full);
    const short = await buildVoiceBrief(d, { ...input, size: "short", dept: "tech" });
    expect(new TextEncoder().encode(short.brief).length).toBeLessThanOrEqual(BRIEF_CAP.short);
    expect(short.sections).not.toContain("Knowledge");
    expect(short.sections).toContain("Who you are");
    // knowledge is dropped before online: huge online section but small knowledge still keeps order
    const only = await buildVoiceBrief(deps({ online: async () => "o ".repeat(4000) }), { ...input, size: "short", dept: "tech" });
    expect(only.sections).not.toContain("Who is online");
    expect(only.sections).toContain("Your tasks");
  });
  it("scrubs secrets, emails and phones from every section", async () => {
    const r = await buildVoiceBrief(
      deps({
        companyState: async () => "Lead: sara@school.sd phone +249 912 345 678 on 2026-12-13",
        online: async () => "TOKEN=abcdef1234567890abcd",
        search: async () => [hit(1, "mail ali@x.org call 0912345678")],
      }),
      { ...input, dept: "tech" },
    );
    expect(r.brief).not.toMatch(/sara@|ali@|912 345|0912345678|abcdef1234567890/);
    expect(r.brief).toContain("2026-12-13");
  });
});

describe("scrub", () => {
  it("removes an email and a phone, keeps dates and short numbers", () => {
    expect(scrubPersonal("a.b+c@mail.example.com / +249-912-345-678 / 2026-12-13 / issue 444")).toBe("[email] / [phone] / 2026-12-13 / issue 444");
  });
  it("drops a section that holds an API key", () => {
    expect(scrubSection("key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123")).not.toContain("sk-ant");
  });
});

describe("voice text", () => {
  it("drops links but keeps their words", () => {
    expect(unlink("see [the epic](https://github.com/databayt/kun/issues/1) and https://x.y/z now")).toBe("see the epic and now");
  });
  it("keeps the sprint line and the top tasks, without URLs", () => {
    const tasks = ["Sprint: Sprint 4", "- kun#1 [todo, P1] One https://github.com/a/1", "- kun#2 [todo, P2] Two https://github.com/a/2", "- kun#3 [todo] Three"].join("\n");
    expect(voiceTasks(tasks, 2)).toBe("Sprint: Sprint 4\n- kun#1 [todo, P1] One\n- kun#2 [todo, P2] Two");
  });
});

describe("unref (voice reads no issue numbers)", () => {
  it("drops repo-qualified, short and bare references", () => {
    expect(unref("- abdout (Abdout) tech · online · on databayt/codebase#5")).toBe("- abdout (Abdout) tech · online ·");
    expect(unref("- machine#169 [in_progress, P1] Issues tab narrows")).toBe("- [in_progress, P1] Issues tab narrows");
    expect(unref("see #12 later")).toBe("see later");
  });
});
