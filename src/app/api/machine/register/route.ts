// POST /api/machine/register — {githubToken, login?, department?, name?, host?, os?} → {login, token, created}.
// The caller proves its GitHub login (one GET /user, the token is never stored or logged); any GitHub
// account gets a Machine row (see decideRegistration) and a fresh bearer token, shown once. Registering
// again rotates the token.
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { db } from "@/lib/db";
import { json, readBody, isResponse } from "@/lib/machine/auth";
import { getProfile, profileForGithub, validDepartments } from "@/lib/machine/profiles";
import { decideRegistration, mintToken, registerSchema, resolveRegistrant, sha256Hex } from "@/lib/machine/register";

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
  if ("error" in who) return json({ error: who.error }, who.status);

  const decision = await decideRegistration(who.github, body.login, {
    rowByGithub: (github) => db.machine.findUnique({ where: { github }, select: { login: true, github: true } }),
    rowByLogin: (login) => db.machine.findUnique({ where: { login }, select: { login: true, github: true } }),
    staticByGithub: profileForGithub,
    staticByLogin: getProfile,
  });
  if ("error" in decision) return json({ error: decision.error, login: decision.login }, decision.status);

  const token = mintToken();
  const tokenHash = await sha256Hex(token);
  const departments = validDepartments(body.department ? [body.department] : []);
  const department = departments[0] ?? null;
  const os = body.os || undefined;
  try {
    if (decision.kind === "create") {
      await db.machine.create({
        data: {
          login: decision.login,
          name: body.name || who.github,
          os: os ?? "",
          tokenHash,
          github: who.github,
          department,
          departments: department ? [department] : [],
        },
      });
      return json({ login: decision.login, token, created: true });
    }
    // An existing machine keeps its departments when a static profile governs them; a row-only one may
    // update its own default department.
    const own = decision.profile ? {} : department ? { department, departments: [department] } : {};
    await db.machine.upsert({
      where: { login: decision.login },
      create: {
        login: decision.login,
        name: decision.profile?.name ?? (body.name || who.github),
        os: os ?? decision.profile?.os ?? "",
        tokenHash,
        github: who.github,
        ...(decision.profile ? {} : { department, departments: department ? [department] : [] }),
      },
      update: { tokenHash, github: who.github, ...(os ? { os } : {}), ...own },
    });
    return json({ login: decision.login, token, created: !decision.rowExists });
  } catch {
    // Unique violation: another registration took this login or GitHub account a moment ago.
    return json({ error: "login_taken", login: decision.login }, 409);
  }
}
