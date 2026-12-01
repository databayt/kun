// POST /api/machine/register — {githubToken, host?, os?} → {login, token}. The caller proves its
// GitHub login (one GET /user, the token is never stored or logged); a login with a machine profile
// gets a Machine row and a fresh bearer token, shown once. Registering again rotates the token.
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { db } from "@/lib/db";
import { json, readBody, isResponse } from "@/lib/machine/auth";
import { mintToken, registerSchema, resolveRegistrant, sha256Hex } from "@/lib/machine/register";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let limiter: Ratelimit | null | undefined;
function getLimiter(): Ratelimit | null {
  if (limiter !== undefined) return limiter;
  limiter =
    process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
      ? new Ratelimit({
          redis: Redis.fromEnv(),
          limiter: Ratelimit.slidingWindow(10, "10 m"),
          prefix: "@upstash/ratelimit/machine-register",
        })
      : null; // no Redis (local dev): fail open
  return limiter;
}

export async function POST(request: Request): Promise<Response> {
  // Per caller, before GitHub is asked anything: this endpoint is unauthenticated by design.
  const ip =
    request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const rl = getLimiter();
  if (rl) {
    const r = await rl.limit(ip).catch(() => null);
    if (r && !r.success)
      return json({ error: "rate_limited" }, 429, {
        "retry-after": String(Math.max(1, Math.ceil((r.reset - Date.now()) / 1000))),
      });
  }
  const body = await readBody(request, registerSchema);
  if (isResponse(body)) return body;

  const who = await resolveRegistrant(body.githubToken);
  if ("error" in who) return json({ error: who.error, ...("login" in who ? { login: who.login } : {}) }, who.status);

  const token = mintToken();
  const tokenHash = await sha256Hex(token);
  const os = body.os || who.profile.os;
  await db.machine.upsert({
    where: { login: who.login },
    create: { login: who.login, name: who.profile.name, os, tokenHash },
    update: { tokenHash, name: who.profile.name, ...(body.os ? { os } : {}) },
  });
  return json({ login: who.login, token });
}
