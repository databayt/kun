// Self-registration: a machine proves who it is with its own GitHub token, gets a bearer token back.
// Pure helpers (no db, no Next) so the contract is testable; the route does the Machine upsert.
// The token scheme is the one scripts/machine-token.mts uses: 32 random bytes as base64url, stored as
// sha256 hex only. The GitHub token is used for one `GET /user` and never stored or logged.
import { z } from "zod";
import type { Profile } from "./profiles";

export const registerSchema = z.object({
  githubToken: z.string().trim().min(10).max(500),
  /** The login the app has saved in its settings, if any: claims an unclaimed machine of that name. */
  login: z.string().trim().max(60).optional(),
  department: z.string().trim().max(40).optional(),
  name: z.string().trim().max(80).optional(),
  host: z.string().trim().max(120).optional(),
  os: z.string().trim().max(60).optional(),
});
export type RegisterBody = z.infer<typeof registerSchema>;

export type RegisterError =
  | { status: 401; error: "bad_github_token" }
  | { status: 403; error: "not_in_databayt" }
  | { status: 409; error: "login_taken"; login: string }
  | { status: 502; error: "github_unreachable" };

/** A machine login: lowercase [a-z0-9-], no edge dashes, at most 32 chars; "" when nothing is left. */
export function sanitizeLogin(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
}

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

/**
 * Whether the token's account can see at least one databayt repository (as a member or a
 * collaborator). This is the gate: no list to keep, and anyone who can take a databayt issue passes.
 */
export async function hasDatabaytAccess(
  githubToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean | "unreachable"> {
  const headers = {
    authorization: `Bearer ${githubToken}`,
    accept: "application/vnd.github+json",
    "user-agent": "kun-machine-register",
    "x-github-api-version": "2022-11-28",
  };
  try {
    for (let page = 1; page <= 5; page++) {
      const res = await fetchImpl(
        `https://api.github.com/user/repos?affiliation=collaborator,organization_member&per_page=100&page=${page}`,
        { headers, cache: "no-store" },
      );
      if (!res.ok) return res.status >= 500 ? "unreachable" : false;
      const repos = (await res.json().catch(() => null)) as { owner?: { login?: unknown } }[] | null;
      if (!Array.isArray(repos)) return false;
      if (repos.some((r) => typeof r?.owner?.login === "string" && r.owner.login.toLowerCase() === "databayt")) return true;
      if (repos.length < 100) return false;
    }
    return false;
  } catch {
    return "unreachable";
  }
}

/** A valid GitHub token whose account has access to databayt may register; the answer is its GitHub login. */
export async function resolveRegistrant(
  githubToken: string,
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<{ github: string } | RegisterError> {
  const who = await githubLogin(githubToken, opts.fetchImpl);
  if ("unreachable" in who) return { status: 502, error: "github_unreachable" };
  if ("rejected" in who) return { status: 401, error: "bad_github_token" };
  const access = await hasDatabaytAccess(githubToken, opts.fetchImpl);
  if (access === "unreachable") return { status: 502, error: "github_unreachable" };
  if (!access) return { status: 403, error: "not_in_databayt" };
  return { github: who.login };
}

export interface RowLite {
  login: string;
  github: string | null;
}

/** The reads `decideRegistration` needs, injected so the rules are testable without a database. */
export interface RegisterLookups {
  rowByGithub(github: string): Promise<RowLite | null>;
  rowByLogin(login: string): Promise<RowLite | null>;
  staticByGithub(github: string): Profile | null;
  staticByLogin(login: string): Profile | null;
}

/** `existing`: bind/rotate the machine `login` (a row may or may not exist yet). `create`: a new row. */
export type Decision =
  | { kind: "existing"; login: string; via: "github" | "profile" | "claim"; profile: Profile | null; rowExists: boolean }
  | { kind: "create"; login: string }
  | { status: 409; error: "login_taken"; login: string };

/**
 * Which machine a GitHub login registers as. Order:
 *  a) a row already owned by this GitHub login (rotate its token);
 *  b) a static profile that names this GitHub login (machines/<login>.json `github`, default the login);
 *  c) the login the app asked for, if it is unclaimed (first claim wins) — a static profile only when
 *     it is not a catalog:all (founder-level) one; claimed by someone else → 409;
 *  d) a fresh machine named after the GitHub login (suffix -2, -3… on collision).
 */
export async function decideRegistration(
  github: string,
  requestedLogin: string | undefined,
  lk: RegisterLookups,
): Promise<Decision> {
  const owned = await lk.rowByGithub(github);
  if (owned) return { kind: "existing", login: owned.login, via: "github", profile: lk.staticByLogin(owned.login), rowExists: true };

  const named = lk.staticByGithub(github);
  if (named) {
    const row = await lk.rowByLogin(named.login);
    return { kind: "existing", login: named.login, via: "profile", profile: named, rowExists: !!row };
  }

  const wanted = sanitizeLogin(requestedLogin ?? "");
  if (wanted) {
    const row = await lk.rowByLogin(wanted);
    const profile = lk.staticByLogin(wanted);
    if (row?.github && row.github !== github) return { status: 409, error: "login_taken", login: wanted };
    if (profile && profile.catalog === "all") return { status: 409, error: "login_taken", login: wanted };
    if (row || profile) return { kind: "existing", login: wanted, via: "claim", profile, rowExists: !!row };
    // A name nobody has: take it for this GitHub account.
    return { kind: "create", login: wanted };
  }

  const base = sanitizeLogin(github) || "machine";
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? base : `${base.slice(0, 28)}-${n}`;
    if (!lk.staticByLogin(candidate) && !(await lk.rowByLogin(candidate))) return { kind: "create", login: candidate };
  }
  return { status: 409, error: "login_taken", login: base };
}

/** A new bearer token: the same bytes and encoding as `pnpm machine:token`. */
export function mintToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
