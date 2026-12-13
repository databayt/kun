import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
const { keywords } = await import("./talk-brief");

describe("keywords (kun#449)", () => {
  it("keeps the words worth searching and lets any of them match", () => {
    expect(keywords("What sprint are we in and what is its goal?")).toBe("sprint or goal");
    expect(keywords("Tell me about the hogwarts admission block")).toBe("hogwarts or admission or block");
  });
  it("drops Arabic filler too", () => {
    expect(keywords("ما هي مهامي في هوجورتس الآن؟")).toBe("مهامي or هوجورتس");
  });
  it("is empty when nothing is worth searching", () => {
    expect(keywords("what is it?")).toBe("");
    expect(keywords("")).toBe("");
  });
  it("keeps at most eight distinct words", () => {
    expect(keywords("alpha beta gamma delta alpha epsilon zeta theta iota kappa lambda").split(" or ")).toHaveLength(8);
  });
});
