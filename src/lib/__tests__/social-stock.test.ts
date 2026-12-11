import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
import { stockOf } from "@/lib/social-stock";

describe("stockOf", () => {
  it("11 scheduled at 3 a week is 3.7 weeks, no gap", () => {
    const s = stockOf("balqalam", 11, new Date("2027-01-07T18:30:00Z"), { withMedia: 1, copyOnly: 88 });
    expect(s.weeksLeft).toBe(3.7);
    expect(s.gap).toBe(0);
    expect(s.lastAt).toBe("2027-01-07T18:30:00.000Z");
  });
  it("an empty brand needs the whole floor", () => {
    const s = stockOf("mkan", 0, null, { withMedia: 0, copyOnly: 12 });
    expect(s).toMatchObject({ weeksLeft: 0, gap: 9, lastAt: null, waitingCopyOnly: 12 });
  });
  it("readied drafts waiting for a yes count toward the floor", () => {
    expect(stockOf("balqalam", 5, null, { withMedia: 3, copyOnly: 80 }).gap).toBe(1);
  });
});
