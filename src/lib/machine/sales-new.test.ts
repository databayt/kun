import { describe, expect, it } from "vitest";
import { isReachable, kigaliDay, newForBrand, newToday, parseDays, sourceOf, summarize, windowStart } from "./sales-new";
import type { Profile } from "./profiles";

const id = (n: number) => `123e4567-e89b-12d3-a456-4266141740${String(n).padStart(2, "0")}`;
const profile = (o: Partial<Profile> = {}): Profile => ({ login: "x", github: "x", name: "X", os: "", department: null, departments: ["sales"], repos: ["hogwarts", "mkan", "kun"], catalog: "profile", ...o });

describe("the window", () => {
  it("days are 1..14, default 1", () => {
    expect([parseDays(null), parseDays("3"), parseDays("14"), parseDays("15"), parseDays("0"), parseDays("x"), parseDays("2.5")]).toEqual([1, 3, 14, 1, 1, 1, 1]);
  });
  it("starts at midnight in Kigali (UTC+2)", () => {
    const now = new Date("2026-12-21T23:30:00Z"); // 01:30 on the 22nd in Kigali
    expect(kigaliDay(now)).toBe("2026-12-22");
    expect(windowStart(now, 1).toISOString()).toBe("2026-12-21T22:00:00.000Z");
    expect(windowStart(now, 3).toISOString()).toBe("2026-12-19T22:00:00.000Z");
  });
});

describe("a row", () => {
  it("a school with only an email in its contact text can be reached", () => {
    expect(isReachable({ principalContact: "Head office · office@school.example" })).toBe(true);
    expect(isReachable({ principalContact: "Head office" })).toBe(false);
  });
  it("source is the part before the colon, lowercase, unknown when empty", () => {
    expect(sourceOf({ sourceReference: "Facebook:group/1" })).toBe("facebook");
    expect(sourceOf({ source: "WhatsApp" })).toBe("whatsapp");
    expect(sourceOf({ sourceReference: "", source: " :x" })).toBe("unknown");
    expect(sourceOf({})).toBe("unknown");
  });
  it("counts by Kigali day and source, scrubs a phone out of the name and never returns the phone", () => {
    const recs = [
      { id: id(1), name: "Bright School +249 912 345 678", stage: "cold", sourceReference: "facebook:a", schoolPhone: "249912345678", address: { addressCity: "Khartoum" }, createdAt: "2026-12-21T21:59:00Z" },
      { id: id(2), name: "Other", stage: "COLD", source: "web", createdAt: "2026-12-21T22:01:00Z" },
      { id: id(3), name: "Third", stage: "COLD", sourceReference: "facebook:b", emails: { primaryEmail: "a@b.co" }, createdAt: "2026-12-21T10:00:00Z" },
      { id: "bad", name: "No id", createdAt: "2026-12-21T10:00:00Z" },
    ];
    const b = summarize("hogwarts", "hogwarts", recs, false);
    expect(b.total).toBe(3);
    expect(b.byDay).toEqual([{ day: "2026-12-22", n: 1 }, { day: "2026-12-21", n: 2 }]);
    expect(b.bySource).toEqual([{ source: "facebook", n: 2 }, { source: "web", n: 1 }]);
    expect(b.reachable).toBe(2);
    expect(b.rows.map((r) => r.id)).toEqual([id(2), id(1), id(3)]);
    expect(b.rows[1]).toMatchObject({ name: "Bright School", stage: "COLD", city: "Khartoum", reachable: true });
    expect(JSON.stringify(b)).not.toMatch(/912|@/);
  });
  it("keeps 50 rows but counts them all", () => {
    const recs = Array.from({ length: 60 }, (_, i) => ({ id: id(i), name: `S${i}`, stage: "COLD", createdAt: new Date(Date.UTC(2026, 11, 21, 0, i)).toISOString() }));
    const b = summarize("mkan", "mkan", recs, false);
    expect([b.total, b.rows.length]).toEqual([60, 50]);
  });
});

/** A fake Twenty that answers `pages` pages per path and counts calls. */
function twenty(key: string, pages: number, fail = false) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    const path = decodeURIComponent(String(url).replace("https://crm-api.databayt.org/rest/", ""));
    calls.push(path);
    if (fail) return new Response("{}", { status: 500 });
    const n = calls.filter((c) => c.startsWith(path.split("?")[0])).length;
    return Response.json({ data: { [key]: [{ id: id(n), name: `S${n}`, stage: "COLD", createdAt: "2026-12-21T10:00:00Z" }] }, pageInfo: { hasNextPage: n < pages, endCursor: `c${n}` } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("one brand", () => {
  const since = new Date("2026-12-20T22:00:00Z");
  it("pages at most three times and says it was capped", async () => {
    const t = twenty("companies", 9);
    const b = await newForBrand({ key: "k" }, "hogwarts", "hogwarts", since, t.f);
    expect(t.calls).toHaveLength(3);
    expect(b).toMatchObject({ total: 3, capped: true, error: null });
    expect(t.calls[0]).toContain(`createdAt[gte]:"${since.toISOString()}"`);
    expect(t.calls[1]).toContain("starting_after=c1");
  });
  it("stops when there is no next page", async () => {
    const t = twenty("tenants", 2);
    const b = await newForBrand({ key: "k" }, "mkan", "mkan", since, t.f);
    expect(t.calls).toHaveLength(2);
    expect(b.capped).toBe(false);
  });
  it("a failure is its own error, never a throw", async () => {
    const b = await newForBrand({ key: "k" }, "databayt", "kun", since, twenty("websiteLeads", 1, true).f);
    expect(b).toMatchObject({ brand: "databayt", total: 0, error: "crm_refused" });
    const none = await newForBrand({ key: undefined }, "mkan", "mkan", since, twenty("tenants", 1).f);
    expect(none.error).toBe("crm_not_configured");
  });
});

describe("the whole answer", () => {
  it("one workspace failing does not stop the others", async () => {
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(String(url));
      if (String(url).includes("/rest/tenants")) return new Response("{}", { status: 500 });
      const key = String(url).includes("/rest/companies") ? "companies" : "websiteLeads";
      return Response.json({ data: { [key]: [{ id: id(1), name: "A", stage: "COLD", createdAt: "2026-12-21T10:00:00Z" }] } });
    }) as unknown as typeof fetch;
    const r = await newToday(profile(), 2, f, new Date("2026-12-21T12:00:00Z"), { TWENTY_API_KEY: "a", TWENTY_MKAN_API_KEY: "b", TWENTY_DATABAYT_API_KEY: "c" });
    expect(r.days).toBe(2);
    expect(r.brands.map((b) => [b.brand, b.total, b.error])).toEqual([["hogwarts", 1, null], ["mkan", 0, "crm_refused"], ["databayt", 1, null]]);
  });
  it("only the brands whose repo the caller has", async () => {
    const r = await newToday(profile({ repos: ["mkan"] }), 1, twenty("tenants", 1).f, new Date("2026-12-21T12:00:00Z"), { TWENTY_MKAN_API_KEY: "b" });
    expect(r.brands.map((b) => b.brand)).toEqual(["mkan"]);
  });
});
