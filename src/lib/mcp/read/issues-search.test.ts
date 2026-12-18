import { beforeEach, describe, expect, it, vi } from "vitest";
const gh = vi.hoisted(() => vi.fn());
vi.mock("@/lib/machine/github", () => ({ gh }));
vi.mock("next/cache", () => ({ unstable_cache: (f: unknown) => f }));
import { pick, readOpen } from "./issues-search";
import type { IssueRow } from "./issues-search";

const raw = (n: number, repo: string, labels: string[], o = {}) => ({ number: n, title: `T${n}`, created_at: "2026-12-01T00:00:00Z", repository: { name: repo }, labels: labels.map((name) => ({ name })), ...o });
const ok = (items: unknown[]) => new Response(JSON.stringify(items));
const row = (o: Partial<IssueRow>): IssueRow => ({ id: "x", repo: "mkan", title: "T", department: "tech", priority: null, holder: null, assignee: null, createdAt: "", ...o });
beforeEach(() => void gh.mockReset());

describe("readOpen", () => {
  it("reads every page, leaves out pull requests and issues of no department, and lists one once", async () => {
    const first = Array.from({ length: 100 }, (_, i) => raw(i, "kun", ["dept:tech", "P1"]));
    const pages: Record<string, unknown[]> = { "1": first, "2": [raw(0, "kun", ["dept:tech"]), raw(500, "mkan", ["dept:sales", "holder:ali"]), raw(501, "mkan", ["dept:tech"], { pull_request: {} }), raw(502, "mkan", ["bug"])] };
    gh.mockImplementation(async (p: string) => ok(pages[new URLSearchParams(p.split("?")[1]).get("page")!] ?? []));
    const { rows } = await readOpen(5);
    expect(rows).toHaveLength(101);
    expect(rows.at(-1)).toMatchObject({ id: "mkan#500", department: "sales", holder: "ali" });
    expect(gh).toHaveBeenCalledTimes(4);
  });
  it("goes on past four full pages", async () => {
    gh.mockImplementation(async (p: string) => {
      const n = Number(new URLSearchParams(p.split("?")[1]).get("page"));
      return ok(n <= 4 ? Array.from({ length: 100 }, (_, i) => raw(n * 1000 + i, "kun", ["dept:tech"])) : []);
    });
    expect((await readOpen()).rows).toHaveLength(400);
    expect(gh).toHaveBeenCalledTimes(8);
  });
  it("fails when one page fails: a short list would be said as the count", async () => {
    gh.mockImplementation(async (p: string) => (p.endsWith("page=3") ? new Response("", { status: 502 }) : ok([])));
    await expect(readOpen()).rejects.toThrow("502");
  });
});

describe("pick", () => {
  const list = { at: 0, rows: [row({ id: "a", title: "Voice: login", holder: "ali" }), row({ id: "b", title: "بطء الدخول", assignee: "ali" }), row({ id: "c", repo: "kun", department: "ceo", title: "Voice" })] };
  it("counts only the departments asked for, and one repo", () => {
    expect(pick(list, { departments: ["tech"] }).total).toBe(2);
    expect(pick(list, { departments: ["tech"], repo: "KUN" })).toEqual({ total: 0, rows: [] });
    expect(pick(list, { departments: ["tech"], repo: "nope" })).toEqual({ total: 0, rows: [], noRepo: true });
    expect(pick(list, { departments: ["tech"], mine: "ali" }).total).toBe(2);
  });
  it("finds title words in both scripts and gives the plain total beside them", () => {
    expect(pick(list, { departments: ["tech"], query: "voice" })).toMatchObject({ total: 1, without: 2 });
    expect(pick(list, { departments: ["tech"], query: "الدخول" })).toMatchObject({ total: 1 });
    expect(pick(list, { departments: ["tech"], query: "urgent" })).toMatchObject({ total: 0, without: 2 });
  });
});
