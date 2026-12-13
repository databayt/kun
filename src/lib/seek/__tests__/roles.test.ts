import { describe, expect, it } from "vitest";
import { ROLES, TRACKS, getRole } from "../tracks/registry";

describe("databayt roles", () => {
  it("has eleven unique roles, none of them a public track", () => {
    const ids = ROLES.map((r) => r.id);
    expect(ids).toHaveLength(11);
    expect(new Set(ids).size).toBe(11);
    const tracks = new Set<string>(TRACKS.map((t) => t.id));
    for (const id of ids) expect(tracks.has(id)).toBe(false);
  });

  it("names seven kinds of counterpart per role: 77 in all", () => {
    for (const role of ROLES) expect(role.whom).toHaveLength(7);
    expect(ROLES.flatMap((r) => r.whom)).toHaveLength(77);
  });

  it("rides only tracks that exist, and only contracts is live", () => {
    const tracks = new Set<string>(TRACKS.map((t) => t.id));
    for (const role of ROLES) if (role.rides) expect(tracks.has(role.rides)).toBe(true);
    expect(ROLES.filter((r) => r.status === "live").map((r) => r.id)).toEqual(["contracts"]);
  });

  it("nudges on day 7 and day 14, in order", () => {
    for (const role of ROLES) expect(role.followUpDays).toEqual([7, 14]);
    expect(getRole("grants").rides).toBe("funding");
  });
});
