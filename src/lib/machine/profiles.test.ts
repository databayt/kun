import { describe, expect, it } from "vitest";
import { allProfiles, buildRoster, profileForGithub, resolveProfile } from "./profiles";
import type { Profile } from "./profiles";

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

describe("one person on a second computer (kun#568)", () => {
  const mk = (login: string, github: string, over: Partial<Profile> = {}): Profile => ({
    login, github, name: login, os: "windows", department: "sales", departments: ["sales"], repos: ["kun"], catalog: "profile", ...over,
  });
  const statics = [mk("boss", "boss-gh", { engine: true, catalog: "all" }), mk("aseel", "Ali-Aseil", { leadOf: ["sales"] }), mk("nogh", "")];
  const row = (login: string, github: string | null) => ({ login, name: "X", os: "windows", github, department: null, departments: [] });

  it("a row with a static login is that profile", () => {
    expect(resolveProfile(row("aseel", null), statics)).toBe(statics[1]);
  });

  it("a row whose proved github equals a static one answers as the person, case-insensitive", () => {
    const p = resolveProfile(row("aseel-win", "ali-aseil"), statics);
    expect(p.login).toBe("aseel");
    expect(p.departments).toEqual(["sales"]);
  });

  it("an alias never gets the engine or full catalog", () => {
    const p = resolveProfile(row("boss-2", "BOSS-GH"), statics);
    expect(p.login).toBe("boss");
    expect(p.engine).toBeUndefined();
    expect(p.catalog).toBe("profile");
  });

  it("an empty github never aliases", () => {
    expect(resolveProfile(row("x-1", ""), statics).login).toBe("x-1");
    expect(resolveProfile(row("x-2", null), statics).login).toBe("x-2");
    expect(resolveProfile(row("x-3", "  "), statics).login).toBe("x-3");
  });

  it("the roster shows a person once, with the most recently seen computer", () => {
    const old = { ...row("aseel", "ali-aseil"), lastSeenAt: new Date(1000) };
    const win = { ...row("aseel-win", "ali-aseil"), lastSeenAt: new Date(5000) };
    const other = { ...row("someone", "sg"), lastSeenAt: null };
    const r = buildRoster([old, win, other], statics);
    expect(r.map((x) => x.profile.login)).toEqual(["boss", "aseel", "nogh", "someone"]);
    expect(r[1].row).toBe(win);
    expect(r[0].row).toBeUndefined();
  });
});
