import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/knowledge/store", () => ({ AREAS: ["docs", "memory", "support", "code"], searchChunks: vi.fn(async () => []), readPath: vi.fn(async () => null) }));
vi.mock("@/lib/machine/views", () => ({ loadTasks: vi.fn(), loadTeam: vi.fn(), isViewError: () => false }));

import type { MachineAuth } from "@/lib/machine/auth";
import { createServer, toolsFor } from "../tools";
import type { Principal } from "../tools";
import { scrubText } from "./scrub";
import { findRoute, getVideo, searchCode, searchKb } from "./search";

const bot: Principal = { kind: "bot", scope: "support" };
const alabidae: Principal = { kind: "bot", scope: "support", school: "alabidae" };
const member: Principal = { kind: "member", auth: { machineId: "m", login: "abdout", profile: { login: "abdout" } } as unknown as MachineAuth };

const item = (id: string, schoolId: string, text: string, updatedAt = "2026-12-01T10:00:00Z") => ({
  id, schoolId, door: "whatsapp", senderRole: "TEACHER", lang: "ar", text, attachments: [], status: "new", issueNumber: null, reply: null, repliedAt: null, createdAt: updatedAt, updatedAt,
});
const ITEMS = [item("c1", "sid-a", "اتصل بي على +249912345678 او 0912345678"), item("c2", "sid-b", "other school case"), item("c3", "sid-a", "mail me ali@example.com, my code is 482913")];

beforeEach(() => {
  process.env.SUPPORT_INBOX_TOKEN = "tok";
  process.env.SUPPORT_SCHOOLS = JSON.stringify({ alabidae: "sid-a", other: "sid-b" });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items: ITEMS, cursor: "2026-12-01T10:00:00Z" })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.SUPPORT_INBOX_TOKEN;
  delete process.env.SUPPORT_SCHOOLS;
});

const text = (r: { content: { text: string }[] }) => r.content[0].text;

describe("tool visibility", () => {
  it("a bot without a school has knowledge tools only and cannot call case tools", async () => {
    expect(toolsFor(bot).map((t) => t.name)).toEqual(["search_knowledge", "read_doc", "search_kb", "find_route", "search_code", "get_video"]);
    for (const name of ["list_cases", "get_case", "open_case", "my_tasks", "nope"]) await expect(createServer(bot).callTool(name, { id: "c1", text: "abc" })).rejects.toThrow();
  });
  it("a school-bound bot gets the case tools", () => {
    expect(toolsFor(alabidae).map((t) => t.name)).toEqual(expect.arrayContaining(["list_cases", "get_case", "open_case"]));
    expect(toolsFor(alabidae).map((t) => t.name)).not.toContain("my_tasks");
  });
});

describe("cases", () => {
  it("a bot asking for another school still only gets its own, scrubbed", async () => {
    const r = await createServer(alabidae).callTool("list_cases", { school: "other" });
    const out = JSON.parse(text(r));
    expect(out.cases.map((c: { id: string }) => c.id).sort()).toEqual(["c1", "c3"]);
    expect(out.cases.every((c: { school: string }) => c.school === "alabidae")).toBe(true);
    const all = text(r);
    expect(all).not.toMatch(/249912345678|0912345678|ali@example\.com|482913/);
    const url = String((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(url).toContain("scrubbed=1");
  });
  it("get_case reports another school's case as not found", async () => {
    const r = await createServer(alabidae).callTool("get_case", { school: "other", id: "c2" });
    expect(r.isError).toBe(true);
    const ok = await createServer(alabidae).callTool("get_case", { id: "c1" });
    expect(JSON.parse(text(ok)).id).toBe("c1");
  });
  it("a member may name any school; an unknown school is an error", async () => {
    const r = await createServer(member).callTool("list_cases", { school: "other" });
    expect(JSON.parse(text(r)).cases.map((c: { id: string }) => c.id)).toEqual(["c2"]);
    expect((await createServer(member).callTool("list_cases", { school: "nowhere" })).isError).toBe(true);
  });
  it("open_case says it is not available", async () => {
    const r = await createServer(alabidae).callTool("open_case", { text: "printer broke" });
    expect(JSON.parse(text(r))).toEqual({ ok: false, reason: "not-available" });
  });
  it("without an inbox token, cases fail closed", async () => {
    delete process.env.SUPPORT_INBOX_TOKEN;
    expect((await createServer(alabidae).callTool("list_cases", {})).isError).toBe(true);
  });
});

describe("scrub", () => {
  it("removes phones, emails, PINs and codes", () => {
    const s = scrubText("call +249 91 234 5678, +966501234567, 0501234567 or ali@example.com. PIN 4821, otp: 123456, رمز الدخول 9876 and 482913");
    expect(s).not.toMatch(/\d{4}/);
    expect(s).not.toContain("@");
    expect(s).toContain("[phone]");
  });
  it("removes national ids and token links but keeps ordinary text, dates and plain links", () => {
    const s = scrubText("id 12345678901234 see https://x.io/reset?token=abc123 and https://balqalam.com/ar/docs on 2026-12-10 at 10:30");
    expect(s).not.toMatch(/12345678901234|token=/);
    expect(s).toContain("https://balqalam.com/ar/docs");
    expect(s).toContain("2026-12-10");
    expect(s).toContain("10:30");
  });
  it("handles Arabic-Indic digits", () => {
    expect(scrubText("رقمي ٠٩١٢٣٤٥٦٧٨")).not.toMatch(/[٠-٩\d]{6}/);
  });
});

describe("knowledge", () => {
  it("search_kb finds an Arabic question", () => {
    const hits = searchKb("كيف أضيف معلم جديد؟", "ar");
    expect(hits[0]?.slug).toBe("add-teacher");
    expect(searchKb("how do I add a student", "en")[0]?.slug).toBe("add-student");
  });
  it("find_route, search_code and get_video answer", () => {
    expect(findRoute("add a student").some((r) => r.path.startsWith("/students"))).toBe(true);
    expect(Array.isArray(searchCode("exam"))).toBe(true);
    const v = getVideo("add-student");
    expect(v[0].url).toMatch(/^https:\/\/cdn\.databayt\.org\/hogwarts\/.+\.mp4\?v=/);
  });
  it("an unknown tool is refused and bad args are an error result", async () => {
    await expect(createServer(member).callTool("rm_rf", {})).rejects.toThrow();
    expect((await createServer(bot).callTool("search_kb", { query: "" })).isError).toBe(true);
  });
});
