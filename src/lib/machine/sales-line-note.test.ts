import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Fetch } from "./sales";
import { countryOf, lineProblem, priceClause, readLineNote, writeLineNote } from "./sales-line-note";

const v2 = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../departments/sales/funnel/hogwarts/v2.json"), "utf8"));
const CO = "11111111-1111-4111-8111-111111111111";

function crm(company: Record<string, unknown>) {
  const patches: unknown[] = [];
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") patches.push(JSON.parse(String(init.body)));
    return Response.json({ data: { company } });
  }) as unknown as Fetch;
  return { patches, fetchFn };
}
const cfg = { key: "k" };

describe("the price", () => {
  it("is v2.json's number for each country, and empty without one", () => {
    const n = (c: string) => v2.price.markets[c].perStudentYear as number;
    expect([n("sd"), n("eg"), n("sa"), n("ae")]).toEqual([6.4, 6.4, 24, 24]);
    for (const c of ["sd", "eg"]) {
      expect(priceClause(c.toUpperCase(), "en")).toBe(`$${n(c).toFixed(2)} per student a year.`);
      expect(priceClause(c, "ar")).toBe(`${n(c)} دولار للطالب في السنة.`);
    }
    expect(priceClause("SA", "en")).toBe(`${n("sa")} SAR per student a year.`);
    expect(priceClause("SA", "ar")).toBe(`${n("sa")} ريال للطالب في السنة.`);
    expect(priceClause("AE", "en")).toBe(`${n("ae")} AED per student a year.`);
    expect(priceClause("AE", "ar")).toBe(`${n("ae")} درهم للطالب في السنة.`);
    expect([priceClause("QA", "en"), priceClause("QA", "ar"), priceClause(null, "en")]).toEqual(["", "", ""]);
  });
  it("places a school by its number when no country is recorded", () => {
    expect([countryOf("sa", "+249900000000"), countryOf("", "+249 900 000 000"), countryOf(null, "0020 100 000 0000"), countryOf("", "+97400000000"), countryOf("", "٠٩٠٠٠٠٠٠٠٠")]).toEqual(["SA", "SD", "EG", "", "SD"]);
  });
});

describe("the line", () => {
  it("keeps hogwarts' rules", () => {
    expect(lineProblem("")).toBeNull();
    expect(lineProblem("We saw your new library.")).toBeNull();
    expect(lineProblem("a\nb")).toBe("one line only");
    expect(lineProblem("x".repeat(161))).toBe("over 160 characters");
    expect(lineProblem("see school.com")).toBe("no links");
    expect(lineProblem("hello {school}")).toBe("no placeholders");
    expect(lineProblem("only 5 USD")).toBe("no prices");
    expect(lineProblem("بخمسة ريال")).toBe("no prices");
  });
  it("reads the line, the lock and the price", async () => {
    const { fetchFn } = crm({ country: "SA", openingLine: "Hi.", openingLineBy: "mate", outreachStatus: "NOT_STARTED" });
    expect(await readLineNote(cfg, CO, fetchFn)).toEqual({ companyId: CO, line: "Hi.", by: "mate", locked: false, price: { ar: "24 ريال للطالب في السنة.", en: "24 SAR per student a year." } });
  });
  it("writes before the first message and is locked after it", async () => {
    const open = crm({});
    expect(await writeLineNote(cfg, CO, " Hi. ", "mate", open.fetchFn)).toEqual({ ok: true, line: "Hi.", by: "mate" });
    expect(open.patches).toEqual([{ openingLine: "Hi.", openingLineBy: "mate" }]);
    const sent = crm({ outreachStatus: "SENT" });
    expect(await writeLineNote(cfg, CO, "Hi.", "mate", sent.fetchFn)).toEqual({ ok: false, status: 409, error: "locked" });
    expect(await writeLineNote(cfg, CO, "www.x.com", "mate", open.fetchFn)).toEqual({ ok: false, status: 400, error: "no links" });
    expect(sent.patches).toEqual([]);
  });
});
