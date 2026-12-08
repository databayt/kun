import { describe, expect, it, vi } from "vitest";
import {
  addRecord,
  addSchema,
  canAdd,
  canUseCrm,
  crmConfig,
  crmPhone,
  escapeQuery,
  findDuplicates,
  listCrm,
  noteRecord,
  sameName,
  samePhone,
  scrub,
  stagesOf,
  updateRecord,
  updateSchema,
} from "./crm";
import type { Profile } from "./profiles";

const A = "123e4567-e89b-12d3-a456-426614174000";
const B = "223e4567-e89b-12d3-a456-426614174000";
const cfg = { key: "k" };
const profile = (o: Partial<Profile>): Profile => ({ login: "x", github: "x", name: "X", os: "", department: null, departments: ["sales"], repos: ["hogwarts"], catalog: "profile", ...o });

interface Call { method: string; path: string; body: unknown }
/** A recording fake of Twenty: `routes` answers by "METHOD path-prefix"; anything unmatched answers {}. */
function twenty(routes: Record<string, unknown> = {}, opts: { failNotes?: boolean } = {}) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const method = init.method ?? "GET";
    const path = decodeURIComponent(String(url).replace("https://crm-api.databayt.org/rest/", ""));
    calls.push({ method, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (opts.failNotes && path.startsWith("notes")) return new Response("{}", { status: 500 });
    if (method === "POST" && path === "notes") return Response.json({ data: { createNote: { id: "n1" } } });
    const hit = Object.keys(routes).find((k) => `${method} ${path}`.startsWith(k));
    return Response.json(hit ? routes[hit] : {});
  }) as unknown as typeof fetch;
  return { f, calls };
}
const patches = (calls: Call[]) => calls.filter((c) => c.method === "PATCH");

describe("rights", () => {
  it("needs sales and the repo in profile.repos", () => {
    expect(canUseCrm(profile({}), "hogwarts")).toBe(true);
    expect(canUseCrm(profile({}), "mkan")).toBe(false);
    expect(canUseCrm(profile({ departments: ["video"] }), "hogwarts")).toBe(false);
  });
  it("keys come from three env names", () => {
    expect(crmConfig("hogwarts", { TWENTY_API_KEY: " a\n" }).key).toBe("a");
    expect(crmConfig("mkan", { TWENTY_MKAN_API_KEY: "b" }).key).toBe("b");
    expect(crmConfig("kun", { TWENTY_DATABAYT_API_KEY: "c" }).key).toBe("c");
    expect(crmConfig("kun", {}).key).toBeUndefined();
  });
  it("canAdd: hogwarts and kun leads, never mkan", () => {
    expect(canAdd("hogwarts", "leads")).toBe(true);
    expect(canAdd("kun", "leads")).toBe(true);
    expect(canAdd("kun", "deals")).toBe(false);
    expect(canAdd("mkan", "leads")).toBe(false);
  });
});

describe("search escaping and scrubbing", () => {
  it("cannot end the value or widen the filter", () => {
    expect(escapeQuery('a" ,or(stage[eq]:LOST) \\ 100%_')).not.toMatch(/["\\%_]/);
    expect(escapeQuery("x".repeat(500)).length).toBe(60);
    expect(escapeQuery(undefined)).toBe("");
  });
  it("removes phones and emails from names", () => {
    expect(scrub("K6682 · +250 788 123 456")).toBe("K6682");
    expect(scrub("Ali a@b.com")).toBe("Ali");
    expect(scrub("مدرسة الأمل")).toBe("مدرسة الأمل");
  });
});

describe("list", () => {
  const rows = [
    { id: A, name: "K6682 · +250788123456", stage: "PICKED", needSummary: "2 bedrooms near +250788000111", phone: { primaryPhoneNumber: "788123456" } },
    { id: B, name: "Joy", stage: "NEW", needSummary: "studio" },
  ];
  it("one call for mkan; the filter is the sub's stages; no phone anywhere in the output", async () => {
    const t = twenty({ "GET tenants": { data: { tenants: rows } } });
    const out = await listCrm(cfg, "mkan", "leads", undefined, t.f);
    expect(t.calls.length).toBe(1);
    expect(t.calls[0].path).toContain('stage[in]:["NEW","SHOWN_HOMES","PICKED","VIEWING","SIGNED","LOST"]');
    expect(JSON.stringify(out)).not.toMatch(/250788/);
    expect(out.canAdd).toBe(false);
    expect(out.canOwn).toBe(false);
    expect(out.members).toEqual([]);
  });
  it("a tenant named by a phone number is titled by the need, and search covers the need", async () => {
    const t = twenty({ "GET tenants": { data: { tenants: [{ id: A, name: "+250 788 123 456", stage: "NEW", needSummary: "2 bedrooms, Remera", source: "WHATSAPP", lastMessageAt: "2026-12-06T08:00:00Z" }] } } });
    const out = await listCrm(cfg, "mkan", "leads", "remera", t.f);
    expect(out.records[0]).toMatchObject({ name: "2 bedrooms, Remera", line: "whatsapp · 2026-12-06" });
    expect(t.calls[0].path).toContain('or(name[ilike]:"%remera%",needSummary[ilike]:"%remera%")');
  });
  it("hogwarts: two calls (records, members), owner names, search spans all stages", async () => {
    const t = twenty({
      "GET companies": { data: { companies: [{ id: A, name: "Al Noor", stage: "WARM", accountOwnerId: B, address: { addressCity: "Khartoum" }, schoolPhone: "+249912345678" }] } },
      "GET workspaceMembers": { data: { workspaceMembers: [{ id: B, name: { firstName: "Sara", lastName: "K" }, userEmail: "s@x.org" }] } },
    });
    const out = await listCrm(cfg, "hogwarts", "deals", 'noor" or', t.f);
    expect(t.calls.length).toBe(2);
    expect(t.calls[0].path).toContain('name[ilike]:"%noor or%"');
    expect(t.calls[0].path).not.toContain("stage[in]");
    expect(out.records[0]).toMatchObject({ owner: "Sara K", line: "Khartoum", stage: "WARM" });
    expect(JSON.stringify(out)).not.toMatch(/249912345678|s@x\.org/);
    expect(out.members).toEqual([{ id: B, name: "Sara K" }]);
  });
  it("caps at 50 and says more", async () => {
    const many = Array.from({ length: 51 }, (_, i) => ({ id: `${i}`.padStart(8, "0") + A.slice(8), name: `n${i}`, stage: "NEW" }));
    const out = await listCrm(cfg, "kun", "leads", undefined, twenty({ "GET websiteLeads": { data: { websiteLeads: many } } }).f);
    expect(out.records.length).toBe(50);
    expect(out.more).toBe(true);
  });
  it("marks guarded stages and the sub's own", () => {
    const h = stagesOf("hogwarts", "leads");
    expect(h.find((s) => s.id === "SHORTLISTED")).toMatchObject({ inSub: true });
    expect(h.find((s) => s.id === "SHORTLISTED")?.why?.en).toBeTruthy();
    expect(h.find((s) => s.id === "WARM")).toMatchObject({ inSub: false });
    expect(h.find((s) => s.id === "WARM")?.why?.ar).toBeTruthy();
    expect(stagesOf("mkan", "payments").find((s) => s.id === "PAID")?.why).toBeTruthy();
    expect(stagesOf("kun", "deals").every((s) => s.why === null)).toBe(true);
  });
});

describe("duplicates", () => {
  it("phone digits match across formats", () => {
    expect(samePhone("249912345678", "0912345678")).toBe(true);
    expect(samePhone("249912345678", "249912345679")).toBe(false);
  });
  it("names fold Arabic and ignore category words", () => {
    expect(sameName("مدرسة النور الأهلية", "مدرسه نور الاهليه")).toBe(true);
    expect(sameName("مدرسة النور", "مدرسة الأمل")).toBe(false);
    expect(sameName("Al Noor International School", "alnoor school")).toBe(false);
    // Two category words in common do not make two schools one.
    expect(sameName("ثانوية الأمل للبنات بنات", "ثانوية الزهراء النموذجية بنات")).toBe(false);
  });
  it("phone wins before name", () => {
    const rows = [
      { id: A, name: "Other", stage: "COLD", schoolPhone: "+249 91 234 5678" },
      { id: B, name: "مدرسة النور الأهلية", stage: "COLD" },
    ];
    expect(findDuplicates(rows, "مدرسه نور الاهليه", "249912345678")).toMatchObject({ reason: "duplicate", matches: [{ id: A }] });
    expect(findDuplicates(rows, "مدرسه نور الاهليه", "")).toMatchObject({ reason: "similar", matches: [{ id: B }] });
  });
  it("addRecord refuses with the matches, writes nothing", async () => {
    const t = twenty({ "GET companies": { data: { companies: [{ id: A, name: "Existing", stage: "WARM", schoolPhone: "0912345678" }] } } });
    const r = await addRecord(cfg, { repo: "hogwarts", sub: "leads", name: "New name", phone: "+249 91 234 5678" }, "ali", t.f);
    expect(r).toEqual({ ok: false, reason: "duplicate", matches: [{ id: A, name: "Existing", stage: "WARM" }] });
    expect(t.calls.some((c) => c.method !== "GET")).toBe(false);
    const t2 = twenty({ "GET companies": { data: { companies: [{ id: B, name: "مدرسة النور الأهلية", stage: "COLD" }] } } });
    const r2 = await addRecord(cfg, { repo: "hogwarts", sub: "leads", name: "نور الأهلية مدرسه" }, "ali", t2.f);
    expect(r2).toMatchObject({ ok: false, reason: "similar", matches: [{ id: B }] });
    expect(t2.calls.some((c) => c.method !== "GET")).toBe(false);
  });
  it("a match on the twentieth page is still found, and a scan that cannot finish refuses", async () => {
    const pages = (last: number) => {
      let n = 0;
      const posts: string[] = [];
      const f = (async (url: string | URL | Request, init?: RequestInit) => {
        if ((init?.method ?? "GET") !== "GET") posts.push(String(url));
        n++;
        const hit = n === last;
        return new Response(JSON.stringify({ data: { companies: hit ? [{ id: A, name: "Existing", stage: "COLD", schoolPhone: "0912345678" }] : [] }, pageInfo: { hasNextPage: !hit, endCursor: `c${n}` } }), { status: 200 });
      }) as typeof fetch;
      return { f, posts };
    };
    const add = { repo: "hogwarts" as const, sub: "leads" as const, name: "Brand new", phone: "+249912345678" };
    const p20 = pages(20);
    expect(await addRecord(cfg, add, "ali", p20.f)).toMatchObject({ ok: false, reason: "duplicate" });
    const endless = pages(0);
    await expect(addRecord(cfg, add, "ali", endless.f)).rejects.toThrow();
    expect([...p20.posts, ...endless.posts]).toEqual([]);
  });
  it("the route answers similar as data, not as an error", async () => {
    vi.doMock("server-only", () => ({}));
    const { crmResult } = await import("./crm-route");
    const res = crmResult({ ok: false, reason: "similar" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: false, reason: "similar" });
  });
  it("confirm passes a similar name, never the same phone", async () => {
    const t = twenty({ "GET companies": { data: { companies: [{ id: B, name: "مدرسة النور الأهلية", stage: "COLD", schoolPhone: "0912345678" }] } }, "POST companies": { data: { createCompany: { id: A } } } });
    const add = { repo: "hogwarts" as const, sub: "leads" as const, name: "نور الأهلية مدرسه", confirm: true };
    expect(await addRecord(cfg, { ...add, phone: "+249 91 234 5678" }, "ali", t.f)).toMatchObject({ ok: false, reason: "duplicate" });
    expect(await addRecord(cfg, add, "ali", t.f)).toEqual({ ok: true, id: A });
  });
});

describe("add", () => {
  it("is refused for mkan before any call", async () => {
    const t = twenty();
    expect(await addRecord(cfg, { repo: "mkan", sub: "leads", name: "Someone" }, "ali", t.f)).toEqual({ ok: false, reason: "not_allowed" });
    expect(t.calls.length).toBe(0);
  });
  it("hogwarts starts at PROSPECT and notes 'Added by'", async () => {
    const t = twenty({ "POST companies": { data: { createCompany: { id: A } } } });
    expect(await addRecord(cfg, { repo: "hogwarts", sub: "leads", name: "Fresh School", phone: "00249 912345678", city: "Omdurman" }, "ali", t.f)).toEqual({ ok: true, id: A });
    const post = t.calls.find((c) => c.method === "POST" && c.path === "companies");
    expect(post?.body).toMatchObject({ name: "Fresh School", stage: "PROSPECT", address: { addressCity: "Omdurman" } });
    expect(t.calls.find((c) => c.path === "notes")?.body).toMatchObject({ bodyV2: { markdown: "Added by ali" } });
    expect(t.calls.find((c) => c.path === "noteTargets")?.body).toEqual({ noteId: "n1", targetCompanyId: A });
  });
  it("kun starts at QUALIFIED with a stable manual fingerprint and a source", async () => {
    const t = twenty({ "POST websiteLeads": { data: { createWebsiteLead: { id: A } } } });
    await addRecord(cfg, { repo: "kun", sub: "leads", name: "Acme Ltd", phone: "+250 788 111 222" }, "ali", t.f);
    const post = t.calls.find((c) => c.method === "POST" && c.path === "websiteLeads")?.body;
    expect(post).toMatchObject({ stage: "QUALIFIED", source: "manual", fingerprint: "manual:250788111222" });
    expect(t.calls.find((c) => c.path === "noteTargets")?.body).toEqual({ noteId: "n1", targetWebsiteLeadId: A });
    const t2 = twenty({ "POST websiteLeads": { data: { createWebsiteLead: { id: A } } } });
    await addRecord(cfg, { repo: "kun", sub: "leads", name: "Acme Ltd" }, "ali", t2.f);
    expect(t2.calls.find((c) => c.method === "POST" && c.path === "websiteLeads")?.body).toMatchObject({ fingerprint: "manual:acme ltd" });
  });
  it("a failed note does not fail the add", async () => {
    const t = twenty({ "POST companies": { data: { createCompany: { id: A } } } }, { failNotes: true });
    expect(await addRecord(cfg, { repo: "hogwarts", sub: "leads", name: "Fresh School" }, "ali", t.f)).toEqual({ ok: true, id: A });
  });
  it("the body schema bounds name and phone", () => {
    expect(addSchema.safeParse({ repo: "kun", sub: "leads", name: "x" }).success).toBe(false);
    expect(addSchema.safeParse({ repo: "kun", sub: "leads", name: "Acme", phone: "12" }).success).toBe(false);
    // A local number has no country: refused, never stored as "+09…".
    expect(addSchema.safeParse({ repo: "kun", sub: "leads", name: "Acme", phone: "0912345678" }).success).toBe(false);
    expect(addSchema.safeParse({ repo: "kun", sub: "leads", name: "Acme", phone: "+249 912345678" }).success).toBe(true);
    expect(addSchema.safeParse({ repo: "evil", sub: "leads", name: "Acme" }).success).toBe(false);
  });
});

describe("update", () => {
  const body = (o: Record<string, unknown>) => updateSchema.parse({ repo: "hogwarts", sub: "leads", id: A, ...o });
  it("a guarded stage without confirm is refused and nothing is called", async () => {
    const t = twenty();
    const r = await updateRecord(cfg, body({ stage: "SHORTLISTED" }), "ali", t.f);
    expect(r).toMatchObject({ ok: false, reason: "confirm" });
    expect(t.calls.length).toBe(0);
    const m = twenty();
    expect(await updateRecord(cfg, updateSchema.parse({ repo: "mkan", sub: "payments", id: A, stage: "PAID" }), "ali", m.f)).toMatchObject({ reason: "confirm" });
    expect(patches(m.calls).length).toBe(0);
  });
  it("confirmed: the PATCH carries stage alone, and a note says OLD → NEW", async () => {
    const t = twenty({ "GET companies/": { data: { company: { stage: "PROSPECT", name: "x" } } } });
    expect(await updateRecord(cfg, body({ stage: "SHORTLISTED", confirm: true }), "ali", t.f)).toEqual({ ok: true });
    expect(patches(t.calls).map((c) => c.body)).toEqual([{ stage: "SHORTLISTED" }]);
    expect(t.calls.find((c) => c.path === "notes")?.body).toMatchObject({ bodyV2: { markdown: "ali: PROSPECT → SHORTLISTED" } });
  });
  it("hogwarts PAID answers use_paid, even confirmed, without a call", async () => {
    const t = twenty();
    expect(await updateRecord(cfg, body({ stage: "PAID", confirm: true }), "ali", t.f)).toEqual({ ok: false, reason: "use_paid" });
    expect(t.calls.length).toBe(0);
  });
  it("an unguarded move works, a failed note still succeeds, an unknown stage is bad", async () => {
    const t = twenty({ "GET websiteLeads/": { data: { websiteLead: { stage: "AUDITED" } } } }, { failNotes: true });
    const r = await updateRecord(cfg, updateSchema.parse({ repo: "kun", sub: "leads", id: A, stage: "QUALIFIED" }), "ali", t.f);
    expect(r).toEqual({ ok: true });
    expect(patches(t.calls).length).toBe(1);
    expect(await updateRecord(cfg, body({ stage: "NEW" }), "ali", twenty().f)).toEqual({ ok: false, reason: "bad_request" });
  });
  it("exactly one change; owner only where there is an owner column", async () => {
    expect(updateSchema.safeParse({ repo: "hogwarts", sub: "leads", id: A, stage: "COLD", phone: "0912345678" }).success).toBe(false);
    expect(updateSchema.safeParse({ repo: "hogwarts", sub: "leads", id: A }).success).toBe(false);
    const t = twenty();
    expect(await updateRecord(cfg, body({ ownerId: B }), "ali", t.f)).toEqual({ ok: true });
    expect(patches(t.calls)[0].body).toEqual({ accountOwnerId: B });
    const k = twenty();
    expect(await updateRecord(cfg, updateSchema.parse({ repo: "kun", sub: "leads", id: A, ownerId: B }), "ali", k.f)).toEqual({ ok: false, reason: "bad_request" });
    expect(k.calls.length).toBe(0);
  });
});

describe("note and phone", () => {
  it("links the note with the object's own column", async () => {
    const t = twenty();
    await noteRecord(cfg, { repo: "mkan", sub: "deals", id: A, note: "called" }, "ali", t.f);
    expect(t.calls.find((c) => c.path === "noteTargets")?.body).toEqual({ noteId: "n1", targetDealId: A });
  });
  it("digits only, an mkan deal asks its tenant", async () => {
    const t = twenty({
      "GET deals/": { data: { deal: { id: A, name: "K1", tenantId: B } } },
      "GET tenants/": { data: { tenant: { phone: { primaryPhoneNumber: "788123456", primaryPhoneCallingCode: "+250" } } } },
    });
    expect(await crmPhone(cfg, "mkan", "deals", A, t.f)).toBe("250788123456");
    // STOP: the number of a tenant who opted out is never handed out, from the tenant or from its deal.
    const stopped = { phone: { primaryPhoneNumber: "788123456", primaryPhoneCallingCode: "+250" }, optOut: true };
    const o = twenty({ "GET deals/": { data: { deal: { id: A, name: "K1", tenantId: B } } }, "GET tenants/": { data: { tenant: stopped } } });
    expect(await crmPhone(cfg, "mkan", "deals", A, o.f)).toBe("");
    expect(await crmPhone(cfg, "mkan", "leads", A, o.f)).toBe("");
    const h = twenty({ "GET companies/": { data: { company: { schoolPhone: "+249 91 234 5678" } } } });
    expect(await crmPhone(cfg, "hogwarts", "leads", A, h.f)).toBe("249912345678");
  });
});
