// Self-registration: a machine proves who it is with its own GitHub token, gets a bearer token back.
// Pure helpers (no db, no Next) so the contract is testable; the route does the Machine upsert.
// The token scheme is the one scripts/machine-token.mts uses: 32 random bytes as base64url, stored as
// sha256 hex only. The GitHub token is used for one `GET /user` and never stored or logged.
import { z } from "zod";
import { profileForGithub } from "./profiles";
import type { Profile } from "./profiles";

export const registerSchema = z.object({
  githubToken: z.string().trim().min(10).max(500),
  host: z.string().trim().max(120).optional(),
  os: z.string().trim().max(60).optional(),
});
export type RegisterBody = z.infer<typeof registerSchema>;

export type RegisterError =
  | { status: 401; error: "bad_github_token" }
  | { status: 403; error: "no_profile"; login: string }
  | { status: 502; error: "github_unreachable" };

/** The GitHub login a token belongs to, lowercased; null when GitHub rejects it (401/403). */
export async function githubLogin(
  githubToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ login: string } | { rejected: true } | { unreachable: true }> {
  let res: Response;
  try {
    res = await fetchImpl("https://api.github.com/user", {
      headers: {
        authorization: `Bearer ${githubToken}`,
        accept: "application/vnd.github+json",
        "user-agent": "kun-machine-register",
        "x-github-api-version": "2022-11-28",
      },
      cache: "no-store",
    });
  } catch {
    return { unreachable: true };
  }
  if (res.status === 401 || res.status === 403) return { rejected: true };
  if (!res.ok) return { unreachable: true };
  const body = (await res.json().catch(() => null)) as { login?: unknown } | null;
  const login = typeof body?.login === "string" ? body.login.trim().toLowerCase() : "";
  return login ? { login } : { rejected: true };
}

/** Who may register: a GitHub login with a machine profile. */
export async function resolveRegistrant(
  githubToken: string,
  opts: { fetchImpl?: typeof fetch; profile?: (login: string) => Profile | null } = {},
): Promise<{ login: string; profile: Profile } | RegisterError> {
  const who = await githubLogin(githubToken, opts.fetchImpl);
  if ("unreachable" in who) return { status: 502, error: "github_unreachable" };
  if ("rejected" in who) return { status: 401, error: "bad_github_token" };
  const profile = (opts.profile ?? profileForGithub)(who.login);
  if (!profile) return { status: 403, error: "no_profile", login: who.login };
  // The machine login is the profile's, which may differ from the GitHub handle.
  return { login: profile.login, profile };
}

/** A new bearer token: the same bytes and encoding as `pnpm machine:token`. */
export function mintToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
