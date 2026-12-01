import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decideRegistration, githubLogin, mintToken, registerSchema, resolveRegistrant, sanitizeLogin, sha256Hex } from "./register";
import type { RegisterLookups, RowLite } from "./register";
import { profileFromRow } from "./profiles";
import type { Profile } from "./profiles";

const ok = (login: unknown) => (async () => Response.json({ login })) as unknown as typeof fetch;
/** /user answers `login`; /user/repos answers repos owned by `owners`. */
const gh = (login: string, owners: string[]) =>
  (async (url: string) =>
    String(url).includes("/user/repos")
      ? Response.json(owners.map((o) => ({ owner: { login: o } })))
      : Response.json({ login })) as unknown as typeof fetch;
const status = (s: number) => (async () => new Response("{}", { status: s })) as unknown as typeof fetch;
const profile = (login: string): Profile => ({
  github: login,
  login,
  name: "X",
  os: "macOS",
  department: null,
  departments: [],
  repos: [],
  catalog: "",
});

describe("register", () => {
  it("mints a token shaped like machine:token and hashes it the same way", async () => {
    const t = mintToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(t).not.toBe(mintToken());
    expect(randomBytes(32).toString("base64url")).toHaveLength(t.length);
    expect(await sha256Hex(t)).toBe(createHash("sha256").update(t).digest("hex"));
  });

  it("reads the login, lowercased", async () => {
    expect(await githubLogin("tok-0123456789", ok("Abdout"))).toEqual({ login: "abdout" });
  });

  it("maps GitHub 401/403 to rejected and 5xx or a network error to unreachable", async () => {
    expect(await githubLogin("tok-0123456789", status(401))).toEqual({ rejected: true });
    expect(await githubLogin("tok-0123456789", status(403))).toEqual({ rejected: true });
    expect(await githubLogin("tok-0123456789", status(502))).toEqual({ unreachable: true });
    const boom = (async () => {
      throw new Error("net");
    }) as unknown as typeof fetch;
    expect(await githubLogin("tok-0123456789", boom)).toEqual({ unreachable: true });
  });

  it("answers bad_github_token, github_unreachable, or the GitHub login", async () => {
    expect(await resolveRegistrant("t".repeat(12), { fetchImpl: status(401) })).toEqual({ status: 401, error: "bad_github_token" });
    expect(await resolveRegistrant("t".repeat(12), { fetchImpl: status(500) })).toEqual({ status: 502, error: "github_unreachable" });
    expect(await resolveRegistrant("t".repeat(12), { fetchImpl: gh("Aseel", ["other", "databayt"]) })).toEqual({ github: "aseel" });
  });

  it("refuses an account with no databayt repository", async () => {
    expect(await resolveRegistrant("t".repeat(12), { fetchImpl: gh("Stranger", ["someone-else"]) })).toEqual({ status: 403, error: "not_in_databayt" });
    expect(await resolveRegistrant("t".repeat(12), { fetchImpl: gh("Stranger", []) })).toEqual({ status: 403, error: "not_in_databayt" });
  });

  it("sanitizes logins", () => {
    expect(sanitizeLogin("Ali_Aseel!")).toBe("ali-aseel");
    expect(sanitizeLogin("--A--")).toBe("a");
    expect(sanitizeLogin("***")).toBe("");
    expect(sanitizeLogin("x".repeat(50))).toHaveLength(32);
  });

  describe("decideRegistration", () => {
    const rows: RowLite[] = [
      { login: "owned", github: "gh-owned" },
      { login: "legacy", github: null },
      { login: "aseel", github: "other-aseel" },
      { login: "newbie", github: "someone" },
    ];
    const statics = [
      { ...profile("aseel"), github: "aseel-gh", catalog: "profile" },
      { ...profile("moed"), github: "moed", catalog: "profile" },
      { ...profile("abdout"), github: "abdout", catalog: "all" },
    ];
    const lk: RegisterLookups = {
      rowByGithub: async (g) => rows.find((r) => r.github === g) ?? null,
      rowByLogin: async (l) => rows.find((r) => r.login === l) ?? null,
      staticByGithub: (g) => statics.find((p) => p.github === g) ?? null,
      staticByLogin: (l) => statics.find((p) => p.login === l) ?? null,
    };

    it("a) rotates the row this GitHub login already owns, whatever login is asked", async () => {
      expect(await decideRegistration("gh-owned", "whatever", lk)).toMatchObject({ kind: "existing", login: "owned", via: "github", rowExists: true });
    });
    it("b) binds the static profile that names this GitHub login", async () => {
      expect(await decideRegistration("moed", undefined, lk)).toMatchObject({ kind: "existing", login: "moed", via: "profile", rowExists: false });
      // an admin-declared github wins even over a row claimed by someone else
      expect(await decideRegistration("aseel-gh", "x", lk)).toMatchObject({ kind: "existing", login: "aseel", via: "profile", rowExists: true });
    });
    it("c) claims an unclaimed row by the requested login, first claim wins", async () => {
      expect(await decideRegistration("fresh", "Legacy", lk)).toMatchObject({ kind: "existing", login: "legacy", via: "claim", rowExists: true });
      expect(await decideRegistration("fresh", "newbie", lk)).toEqual({ status: 409, error: "login_taken", login: "newbie" });
    });
    it("c) claims an unclaimed low-privilege static profile, never a catalog:all one", async () => {
      expect(await decideRegistration("fresh", "moed", lk)).toMatchObject({ kind: "existing", via: "claim", login: "moed" });
      expect(await decideRegistration("fresh", "abdout", lk)).toEqual({ status: 409, error: "login_taken", login: "abdout" });
    });
    it("c) 409s a static profile whose row another GitHub account holds", async () => {
      expect(await decideRegistration("fresh", "aseel", lk)).toEqual({ status: 409, error: "login_taken", login: "aseel" });
    });
    it("d) creates a machine named after the GitHub login, suffixed on collision", async () => {
      expect(await decideRegistration("Brand-New", undefined, lk)).toEqual({ kind: "create", login: "brand-new" });
      expect(await decideRegistration("legacy", undefined, lk)).toEqual({ kind: "create", login: "legacy-2" });
      expect(await decideRegistration("moed_", undefined, { ...lk, staticByGithub: () => null })).toEqual({ kind: "create", login: "moed-2" });
    });
    it("d) uses a requested login nobody has", async () => {
      expect(await decideRegistration("fresh", "my-mac", lk)).toEqual({ kind: "create", login: "my-mac" });
    });
  });

  it("validates the body", () => {
    expect(registerSchema.safeParse({ githubToken: "short" }).success).toBe(false);
    expect(registerSchema.safeParse({ githubToken: "gho_0123456789", host: "mac", os: "macOS" }).success).toBe(true);
  });
});

describe("profileFromRow", () => {
  it("builds a profile from a row: valid departments, their packs' repos, the profile catalog", () => {
    const p = profileFromRow({ login: "x", name: "X", os: "linux", github: "gx", department: "video", departments: ["video", "bogus", "video"] });
    expect(p).toMatchObject({ login: "x", github: "gx", department: "video", departments: ["video"], catalog: "profile" });
    expect(p.repos.length).toBeGreaterThan(0);
  });
  it("defaults to the first department, or none", () => {
    expect(profileFromRow({ login: "x", name: "X", os: "", github: null, department: "nope", departments: ["image", "tech"] }).department).toBe("image");
    expect(profileFromRow({ login: "x", name: "X", os: "", github: null, department: null, departments: null })).toMatchObject({ department: null, departments: [], repos: [], github: "x" });
  });
});
