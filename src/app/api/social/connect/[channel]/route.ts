// Start of the OAuth connect flow for a brand's publishing lane.
//
//   GET /api/social/connect/<linkedin|x|tiktok|youtube>?brand=<id>[&account=<LinkedIn org id>]
//
// Contributor-gated (the same session check the social Server Actions use).
// Redirects to the platform's consent screen with a signed, expiring `state`
// and, where the platform supports it, a PKCE challenge whose verifier rides in
// an httpOnly cookie. Missing client credentials answer 503 in plain words.

import { NextResponse } from "next/server";
import { requireMarketing } from "@/lib/auth-guard";
import { PRODUCT_IDS } from "@/components/root/social/products";
import {
  buildAuthorizeUrl,
  isOAuthChannel,
  missingOAuthEnv,
  newPkce,
  PROVIDERS,
  signState,
} from "@/lib/social-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PKCE_COOKIE = "kun_social_pkce";

function text(message: string, status: number): Response {
  return new Response(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

export async function GET(
  request: Request,
  ctx: { params: Promise<{ channel: string }> },
): Promise<Response> {
  const { channel } = await ctx.params;
  if (!isOAuthChannel(channel)) {
    return text(`Unknown channel "${channel}".`, 404);
  }
  if (!(await requireMarketing())) {
    return text("Only the marketing department can connect a brand channel.", 403);
  }

  const url = new URL(request.url);
  const brand = url.searchParams.get("brand") ?? "";
  if (!(PRODUCT_IDS as readonly string[]).includes(brand)) {
    return text(`Unknown or missing brand "${brand}".`, 400);
  }
  const account = (url.searchParams.get("account") ?? "").trim();
  if (channel === "linkedin" && !/^(urn:li:organization:)?\d+$/.test(account)) {
    return text(
      "LinkedIn needs ?account=<organization id> — the page the brand posts as.",
      400,
    );
  }

  const missing = missingOAuthEnv(channel);
  if (missing.length > 0) {
    return text(`${channel} is not configured: ${missing.join(", ")} not set.`, 503);
  }
  if (!(process.env.CRON_SECRET ?? "").trim()) {
    return text("CRON_SECRET not set — connect state cannot be signed.", 503);
  }
  if (!(process.env.SOCIAL_CREDENTIAL_KEY ?? "").trim()) {
    return text("SOCIAL_CREDENTIAL_KEY not set — tokens could not be stored.", 503);
  }

  const pkce = PROVIDERS[channel].pkce ? newPkce() : undefined;
  const state = signState({ b: brand, c: channel, ...(account ? { a: account } : {}) });
  const res = NextResponse.redirect(
    buildAuthorizeUrl(channel, state, pkce?.challenge),
  );
  if (pkce) {
    res.cookies.set(`${PKCE_COOKIE}_${channel}`, pkce.verifier, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/api/social/connect",
      maxAge: 600,
    });
  }
  return res;
}
