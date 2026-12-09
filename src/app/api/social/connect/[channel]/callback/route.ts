// OAuth callback: verify the signed state, exchange the code, store the brand's
// credential (sealed). Re-checks the contributor session — the state proves the
// flow was started by someone authorised, the session proves it is still them.

import { requireMarketing } from "@/lib/auth-guard";
import { saveCredential } from "@/lib/social-credentials";
import {
  discoverAccountId,
  exchangeCode,
  isOAuthChannel,
  PROVIDERS,
  verifyState,
} from "@/lib/social-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PKCE_COOKIE = "kun_social_pkce";

function page(title: string, body: string, status: number): Response {
  const esc = (s: string) =>
    s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><body style="font-family:system-ui;max-width:32rem;margin:4rem auto"><h1>${esc(title)}</h1><p>${esc(body)}</p></body>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

function cookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}

export async function GET(
  request: Request,
  ctx: { params: Promise<{ channel: string }> },
): Promise<Response> {
  const { channel } = await ctx.params;
  if (!isOAuthChannel(channel)) return page("Unknown channel", channel, 404);
  if (!(await requireMarketing())) {
    return page("Not allowed", "Only the marketing department can connect a brand channel. Sign in with a marketing account and start again.", 403);
  }

  const q = new URL(request.url).searchParams;
  const denied = q.get("error");
  if (denied) {
    return page("Connection declined", q.get("error_description") ?? denied, 400);
  }
  const verified = verifyState(q.get("state") ?? "");
  if (!verified.ok) return page("Link rejected", verified.error, 403);
  const { state } = verified;
  if (state.c !== channel) return page("Link rejected", "channel mismatch", 403);

  const code = q.get("code");
  if (!code) return page("Missing code", "The platform sent no authorization code.", 400);

  const verifier = PROVIDERS[channel].pkce
    ? cookie(request, `${PKCE_COOKIE}_${channel}`)
    : undefined;
  if (PROVIDERS[channel].pkce && !verifier) {
    return page("Link rejected", "PKCE cookie missing or expired — start again.", 400);
  }

  const ex = await exchangeCode(channel, code, verifier);
  if (!ex.ok) return page("Token exchange failed", ex.error, 502);

  let accountId = "";
  try {
    accountId = await discoverAccountId(channel, ex.tokens, state.a);
  } catch {
    /* handled below */
  }
  if (!accountId) {
    return page("Account unknown", `Could not resolve the ${channel} account id.`, 502);
  }

  try {
    await saveCredential({
      brand: state.b,
      channel,
      accessToken: ex.tokens.accessToken,
      refreshToken: ex.tokens.refreshToken,
      expiresAt: ex.tokens.expiresInSec
        ? new Date(Date.now() + ex.tokens.expiresInSec * 1000)
        : null,
      accountId,
      scopes: ex.tokens.scope ?? PROVIDERS[channel].scopes.join(" "),
    });
  } catch (err: unknown) {
    return page("Could not store the credential", err instanceof Error ? err.message : "db error", 500);
  }

  const res = page(
    "Connected",
    `${channel} is connected for ${state.b} (account ${accountId}). The lane stays unwired until its flag is flipped.`,
    200,
  );
  res.headers.append(
    "set-cookie",
    `${PKCE_COOKIE}_${channel}=; Path=/api/social/connect; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
  );
  return res;
}
