import { describe, expect, it } from "vitest";
import { countActiveDays, dayKey, lastDays, setsFromRows } from "./activity";

describe("machine activity", () => {
  it("keys the UTC day", () => {
    expect(dayKey(new Date("2026-12-03T23:59:59Z"))).toBe("2026-12-03");
    expect(dayKey(new Date("2026-12-04T00:00:00Z"))).toBe("2026-12-04");
  });

  it("lists days newest first across a month boundary", () => {
    const d = lastDays(new Date("2026-12-02T10:00:00Z"), 4);
    expect(d).toEqual(["2026-12-02", "2026-12-01", "2026-11-30", "2026-11-29"]);
    expect(lastDays(new Date("2026-12-03T00:00:00Z"))).toHaveLength(30);
  });

  it("counts the 7- and 30-day windows once per day", () => {
    const days = lastDays(new Date("2026-12-03T00:00:00Z"));
    const sets: (string[] | null)[] = days.map(() => null);
    sets[0] = ["abdout", "ali-aseil", "abdout"]; // duplicate counts once
    sets[2] = ["abdout"];
    sets[6] = ["abdout"]; // last day inside 7
    sets[7] = ["abdout", "ali-aseil"]; // first day outside 7
    sets[29] = ["ali-aseil"];
    const r = countActiveDays(days, sets);
    expect(r.get("abdout")).toEqual({ activeDays7: 3, activeDays30: 4 });
    expect(r.get("ali-aseil")).toEqual({ activeDays7: 1, activeDays30: 3 });
    expect(r.get("nobody")).toBeUndefined();
  });

  it("ignores sets past the window", () => {
    expect(countActiveDays(["2026-12-03"], [["a"], ["a"]]).get("a")).toEqual({ activeDays7: 1, activeDays30: 1 });
  });

  it("turns MachineDay rows into per-day sets, ignoring days outside the window", () => {
    const days = ["2026-12-03", "2026-12-02"];
    const sets = setsFromRows(days, [
      { login: "abdout", day: "2026-12-03" },
      { login: "ali-aseil", day: "2026-12-02" },
      { login: "abdout", day: "2026-11-01" },
    ]);
    expect(sets).toEqual([["abdout"], ["ali-aseil"]]);
    expect(countActiveDays(days, sets).get("abdout")).toEqual({ activeDays7: 1, activeDays30: 1 });
  });
});
