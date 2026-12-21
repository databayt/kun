import { describe, expect, it } from "vitest";
import { doorAnswerSchema, doorWeeks, normalizeDoors } from "./sales-doors";

describe("the door report", () => {
  it("keeps ids, doors and counts, and drops everything else", () => {
    const out = normalizeDoors({
      ready: true,
      weeks: [
        { door: "site-hero", week: "2026-12-21", clicks: 4, leads: 2, answered: 1, notAnswered: 1, trials: -1, paid: "x" },
        { door: "Bad Door", week: "2026-12-21" },
      ],
      open: [{ id: "lead_1", door: "site-hero", ageMinutes: 61, phone: "+249900000000", name: "someone" }, { id: "a b", door: "x" }],
    });
    expect(out.weeks).toEqual([{ door: "site-hero", week: "2026-12-21", clicks: 4, leads: 2, answered: 1, notAnswered: 1, trials: 0, paid: 0 }]);
    expect(out.open).toEqual([{ id: "lead_1", door: "site-hero", ageMinutes: 61 }]);
  });
  it("is not ready unless hogwarts says so", () => {
    for (const raw of [null, {}, { ready: false, weeks: [{ door: "a", week: "2026-12-21" }] }]) expect(normalizeDoors(raw)).toEqual({ ready: false, weeks: [], open: [] });
  });
  it("bounds the weeks and the answer", () => {
    expect([doorWeeks("4"), doorWeeks("99"), doorWeeks(null), doorWeeks("x")]).toEqual([4, 8, 8, 8]);
    expect(doorAnswerSchema.safeParse({ id: "l1", answeredBy: "team" }).success).toBe(true);
    expect(doorAnswerSchema.safeParse({ id: "l1/..", answeredBy: "team" }).success).toBe(false);
    expect(doorAnswerSchema.safeParse({ id: "l1", answeredBy: "team", stage: "won" }).success).toBe(false);
  });
});
