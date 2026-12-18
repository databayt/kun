import { beforeEach, describe, expect, it, vi } from "vitest";
const gh = vi.hoisted(() => vi.fn());
vi.mock("@/lib/machine/github", () => ({ gh }));
import { findIssues, forgetIssues, searchText } from "./issues-search";

const reply = (total: number, items: unknown[]) => new Response(JSON.stringify({ total_count: total, items }));
const hit = (n: number, label: string) => ({ number: n, title: `T${n}`, created_at: "2026-12-01T00:00:00Z", repository_url: "https://api.github.com/repos/databayt/mkan", labels: [{ name: label }, "holder:ali"] });
const asked = () => gh.mock.calls.map((c) => new URLSearchParams(String(c[0]).split("?")[1]).get("q"));
beforeEach(() => {
  gh.mockReset();
  forgetIssues();
});

describe("the search text", () => {
  it("names the org or the repo, never both, and the caller's departments as either-or", () => {
    expect(searchText({ departments: ["tech", "sales"] })).toBe("org:databayt is:issue is:open label:dept:tech,dept:sales");
    const one = searchText({ departments: ["tech"], repo: "mkan", mine: "ali" });
    expect(one).toBe("repo:databayt/mkan is:issue is:open label:dept:tech label:for:ali,holder:ali");
    expect(one).not.toContain("org:");
  });
  it("lets no word of the model's become a qualifier", () => {
    expect(searchText({ departments: ["tech"], query: 'login" repo:other/x -label:dept:tech OR is:closed' })).toBe("org:databayt is:issue is:open label:dept:tech login repo other x label dept tech is closed in:title");
    expect(searchText({ departments: ["tech"], repo: "mkan org:other" })).toBeNull();
    expect(searchText({ departments: [] })).toBeNull();
    expect(searchText({ departments: ["tech"], query: "بطء الدخول" })).toContain("بطء الدخول in:title");
  });
});

describe("findIssues", () => {
  it("makes two searches, gives the true total, and lists an issue once", async () => {
    gh.mockImplementation(async (p: string) => (decodeURIComponent(p).includes("P0,P1") ? reply(1, [hit(1, "P0")]) : reply(303, [hit(1, "P0"), hit(2, "P3")])));
    const f = await findIssues({ departments: ["tech"] }, 0);
    expect(f.total).toBe(303);
    expect(f.rows.map((r) => [r.id, r.priority, r.holder])).toEqual([["mkan#1", 0, "ali"], ["mkan#2", 3, "ali"]]);
    expect(asked()).toHaveLength(2);
  });
  it("keeps an answer a minute, and never a failure", async () => {
    gh.mockImplementation(async () => new Response("", { status: 403 }));
    await expect(findIssues({ departments: ["tech"] }, 0)).rejects.toThrow();
    gh.mockImplementation(async () => reply(0, []));
    await findIssues({ departments: ["tech"] }, 0);
    await findIssues({ departments: ["tech"] }, 59_000);
    expect(gh).toHaveBeenCalledTimes(4);
    await findIssues({ departments: ["tech"] }, 61_000);
    expect(gh).toHaveBeenCalledTimes(6);
  });
  it("gives the plain total beside a title search, so nine matches are never said as nine open", async () => {
    gh.mockImplementation(async (p: string) => (decodeURIComponent(p).includes("in:title") ? reply(9, [hit(1, "P0")]) : reply(311, [])));
    expect(await findIssues({ departments: ["tech"], query: "issue" })).toMatchObject({ total: 9, without: 311 });
  });
  it("says so for a repo that does not exist", async () => {
    gh.mockImplementation(async () => new Response("", { status: 422 }));
    expect(await findIssues({ departments: ["tech"], repo: "nope" })).toEqual({ total: 0, rows: [], noRepo: true });
  });
});
