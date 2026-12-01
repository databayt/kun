import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { githubLogin, mintToken, registerSchema, resolveRegistrant, sha256Hex } from "./register";
import type { Profile } from "./profiles";

const ok = (login: unknown) => (async () => Response.json({ login })) as unknown as typeof fetch;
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

  it("answers bad_github_token, no_profile, github_unreachable, or the profile", async () => {
    const find = (l: string) => (l === "abdout" ? profile(l) : null);
    expect(await resolveRegistrant("t".repeat(12), { fetchImpl: status(401), profile: find })).toEqual({ status: 401, error: "bad_github_token" });
    expect(await resolveRegistrant("t".repeat(12), { fetchImpl: ok("stranger"), profile: find })).toEqual({ status: 403, error: "no_profile", login: "stranger" });
    expect(await resolveRegistrant("t".repeat(12), { fetchImpl: status(500), profile: find })).toEqual({ status: 502, error: "github_unreachable" });
    const got = await resolveRegistrant("t".repeat(12), { fetchImpl: ok("abdout"), profile: find });
    expect("login" in got && got.login).toBe("abdout");
  });

  it("validates the body", () => {
    expect(registerSchema.safeParse({ githubToken: "short" }).success).toBe(false);
    expect(registerSchema.safeParse({ githubToken: "gho_0123456789", host: "mac", os: "macOS" }).success).toBe(true);
  });
});
