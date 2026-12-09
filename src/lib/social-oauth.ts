// OAuth plumbing for the four direct publishing lanes (LinkedIn, X, TikTok,
// YouTube): provider table, authorize URL, code exchange, refresh, and the
// signed `state` that ties a callback to the admin who started the connect.
//
// No database in here — social-credentials.ts persists what this returns.
// Client ids/secrets come from env; a missing pair is a reported state
// (`oauthConfigured`), never a throw.

import crypto from "node:crypto";

export const OAUTH_CHANNELS = ["linkedin", "x", "tiktok", "youtube"] as const;
export type OAuthChannel = (typeof OAUTH_CHANNELS)[number];

export function isOAuthChannel(id: string): id is OAuthChannel {
  return (OAUTH_CHANNELS as readonly string[]).includes(id);
}

interface Provider {
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  idEnv: string;
  secretEnv: string;
  /** Name the platform gives the client id in form bodies. */
  idParam: "client_id" | "client_key";
  /** PKCE S256 on the authorize leg. */
  pkce: boolean;
  /** Extra authorize params. */
  authorizeExtra?: Record<string, string>;
  /** Scope separator on the authorize URL (TikTok wants commas). */
  scopeJoin: " " | ",";
  /** Client secret sent as HTTP Basic instead of in the body (X). */
  basicAuth?: boolean;
}

export const PROVIDERS: Record<OAuthChannel, Provider> = {
  linkedin: {
    authorizeUrl: "https://www.linkedin.com/oauth/v2/authorization",
    tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
    // w_organization_social posts as an organization the member administers.
    scopes: ["w_organization_social"],
    idEnv: "LINKEDIN_CLIENT_ID",
    secretEnv: "LINKEDIN_CLIENT_SECRET",
    idParam: "client_id",
    pkce: false, // LinkedIn's 3-legged docs do not describe PKCE
    scopeJoin: " ",
  },
  x: {
    authorizeUrl: "https://x.com/i/oauth2/authorize",
    tokenUrl: "https://api.x.com/2/oauth2/token",
    // offline.access is what yields a refresh token.
    scopes: [
      "tweet.read",
      "tweet.write",
      "users.read",
      "offline.access",
      "media.write",
    ],
    idEnv: "X_CLIENT_ID",
    secretEnv: "X_CLIENT_SECRET",
    idParam: "client_id",
    pkce: true,
    scopeJoin: " ",
    basicAuth: true,
  },
  tiktok: {
    authorizeUrl: "https://www.tiktok.com/v2/auth/authorize/",
    tokenUrl: "https://open.tiktokapis.com/v2/oauth/token/",
    scopes: ["user.info.basic", "video.publish"],
    idEnv: "TIKTOK_CLIENT_KEY",
    secretEnv: "TIKTOK_CLIENT_SECRET",
    idParam: "client_key",
    pkce: false,
    scopeJoin: ",",
  },
  youtube: {
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    // youtube.readonly only to read the channel id after connecting.
    scopes: [
      "https://www.googleapis.com/auth/youtube.upload",
      "https://www.googleapis.com/auth/youtube.readonly",
    ],
    idEnv: "YOUTUBE_CLIENT_ID",
    secretEnv: "YOUTUBE_CLIENT_SECRET",
    idParam: "client_id",
    pkce: false,
    // Google only returns a refresh token with offline access + consent.
    authorizeExtra: { access_type: "offline", prompt: "consent" },
    scopeJoin: " ",
  },
};

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

/** Which env vars are missing for this lane — empty when it can connect. */
export function missingOAuthEnv(channel: OAuthChannel): string[] {
  const p = PROVIDERS[channel];
  return [p.idEnv, p.secretEnv].filter((n) => !env(n));
}

/**
 * Callback base. Never the request's Host header (attacker-controlled) — same
 * rule as the approval links.
 */
export function redirectUri(channel: OAuthChannel): string {
  const base = env("SOCIAL_PUBLIC_URL") || "https://kun.databayt.org";
  return `${base.replace(/\/$/, "")}/api/social/connect/${channel}/callback`;
}

// ---------------------------------------------------------------- state

export interface ConnectState {
  /** brand */
  b: string;
  /** channel */
  c: OAuthChannel;
  /** account hint (LinkedIn organization id) */
  a?: string;
  /** nonce, also the PKCE cookie's binding */
  n: string;
  /** expiry, epoch seconds */
  e: number;
}

function stateSecret(): string {
  const v = env("CRON_SECRET");
  if (!v) throw new Error("CRON_SECRET not set — connect state cannot be signed");
  return v;
}

function sign(body: string): string {
  return crypto
    .createHmac("sha256", stateSecret())
    .update(`social-connect.${body}`)
    .digest("base64url");
}

export function signState(
  s: Omit<ConnectState, "n" | "e">,
  ttlSeconds = 600,
): string {
  const full: ConnectState = {
    ...s,
    n: crypto.randomBytes(12).toString("base64url"),
    e: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = Buffer.from(JSON.stringify(full)).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function verifyState(
  token: string,
): { ok: true; state: ConnectState } | { ok: false; error: string } {
  const [body, sig] = token.split(".");
  if (!body || !sig) return { ok: false, error: "malformed state" };
  let expected: string;
  try {
    expected = sign(body);
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : "no key" };
  }
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: "bad state signature" };
  }
  try {
    const state = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as ConnectState;
    if (
      typeof state.e !== "number" ||
      state.e < Math.floor(Date.now() / 1000) ||
      !state.b ||
      !isOAuthChannel(state.c)
    ) {
      return { ok: false, error: "state expired or incomplete" };
    }
    return { ok: true, state };
  } catch {
    return { ok: false, error: "malformed state" };
  }
}

// ----------------------------------------------------------------- PKCE

export function newPkce(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");
  return { verifier, challenge };
}

export function buildAuthorizeUrl(
  channel: OAuthChannel,
  state: string,
  challenge?: string,
): string {
  const p = PROVIDERS[channel];
  const url = new URL(p.authorizeUrl);
  url.searchParams.set(p.idParam, env(p.idEnv));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirectUri(channel));
  url.searchParams.set("scope", p.scopes.join(p.scopeJoin));
  url.searchParams.set("state", state);
  for (const [k, v] of Object.entries(p.authorizeExtra ?? {})) {
    url.searchParams.set(k, v);
  }
  if (p.pkce && challenge) {
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
  }
  return url.toString();
}

// ---------------------------------------------------------- token calls

export interface TokenSet {
  accessToken: string;
  /** Absent when the platform did not return one (Google on refresh). */
  refreshToken?: string;
  expiresInSec?: number;
  scope?: string;
  /** TikTok returns the account id with the token. */
  openId?: string;
}

async function tokenCall(
  channel: OAuthChannel,
  form: Record<string, string>,
): Promise<{ ok: true; tokens: TokenSet } | { ok: false; error: string }> {
  const p = PROVIDERS[channel];
  const id = env(p.idEnv);
  const secret = env(p.secretEnv);
  if (!id || !secret) {
    return {
      ok: false,
      error: `${missingOAuthEnv(channel).join(" / ")} not set`,
    };
  }
  const body = new URLSearchParams(form);
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
  };
  if (p.basicAuth) {
    headers.Authorization = `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`;
    body.set(p.idParam, id);
  } else {
    body.set(p.idParam, id);
    body.set("client_secret", secret);
  }
  try {
    const res = await fetch(p.tokenUrl, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(15000),
    });
    const json = (await res.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const access = typeof json?.access_token === "string" ? json.access_token : "";
    if (!res.ok || !access) {
      // Surface the platform's own words; never the request body (it holds the secret).
      const msg =
        (typeof json?.error_description === "string" && json.error_description) ||
        (typeof json?.message === "string" && json.message) ||
        (typeof json?.error === "string" && json.error) ||
        `${channel} token endpoint answered ${res.status}`;
      return { ok: false, error: String(msg) };
    }
    return {
      ok: true,
      tokens: {
        accessToken: access,
        refreshToken:
          typeof json?.refresh_token === "string" ? json.refresh_token : undefined,
        expiresInSec:
          typeof json?.expires_in === "number" ? json.expires_in : undefined,
        scope: typeof json?.scope === "string" ? json.scope : undefined,
        openId: typeof json?.open_id === "string" ? json.open_id : undefined,
      },
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "token request failed",
    };
  }
}

export function exchangeCode(
  channel: OAuthChannel,
  code: string,
  verifier?: string,
) {
  const form: Record<string, string> = {
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(channel),
  };
  if (PROVIDERS[channel].pkce && verifier) form.code_verifier = verifier;
  return tokenCall(channel, form);
}

export function refreshTokens(channel: OAuthChannel, refreshToken: string) {
  return tokenCall(channel, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
}

// ------------------------------------------------- account id discovery

/**
 * The platform account id to post as. LinkedIn organizations are chosen by the
 * admin starting the connect (`account` hint) — a token alone cannot say which
 * page of several is meant.
 */
export async function discoverAccountId(
  channel: OAuthChannel,
  tokens: TokenSet,
  hint?: string,
): Promise<string> {
  const auth = { Authorization: `Bearer ${tokens.accessToken}` };
  const get = async (url: string) => {
    const res = await fetch(url, {
      headers: auth,
      signal: AbortSignal.timeout(10000),
    });
    return (await res.json().catch(() => null)) as Record<string, any> | null;
  };
  switch (channel) {
    case "linkedin":
      return (hint ?? "").replace(/^urn:li:organization:/, "");
    case "tiktok":
      return tokens.openId ?? "";
    case "x":
      return String((await get("https://api.x.com/2/users/me"))?.data?.id ?? "");
    case "youtube":
      return String(
        (
          await get(
            "https://www.googleapis.com/youtube/v3/channels?part=id&mine=true",
          )
        )?.items?.[0]?.id ?? "",
      );
  }
}
