import { describe, expect, it } from "vitest";
import { allProfiles, profileForGithub } from "./profiles";

describe("who a GitHub account may register as", () => {
  it("never matches a teammate by a name nobody confirmed (GitHub's `samia` is a stranger)", () => {
    expect(profileForGithub("samia")).toBeNull();
    expect(profileForGithub("")).toBeNull();
    expect(profileForGithub("ABDOUT")?.login).toBe("abdout");
  });

  it("full access always has a confirmed GitHub account behind it", () => {
    for (const p of allProfiles()) if (p.catalog === "all") expect(p.github, p.login).not.toBe("");
  });

  it("one computer does the engine's work", () => {
    expect(allProfiles().filter((p) => p.engine).map((p) => p.login)).toEqual(["abdout"]);
  });
});
