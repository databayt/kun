// GET / PUT /api/machine/loops/<social|outreach>/config — the loop's tunable config (kun#376).
// GET: any authenticated machine. PUT { baseVersion, config }: the loop's department (social -> marketing,
// outreach -> sales); 409 { error: "version_conflict", current } when baseVersion is not the stored version.
import { db } from "@/lib/db";
import { authenticate, isResponse, json } from "@/lib/machine/auth";
import { readLoopConfig } from "@/lib/machine/loop-config-store";
import {
  guardConfig,
  isLoopId,
  putLoopConfigSchema,
  validateConfig,
  type LoopId,
} from "@/lib/machine/loops";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEPARTMENT: Record<LoopId, "marketing" | "sales"> = {
  social: "marketing",
  outreach: "sales",
};

const isUnique = (e: unknown): boolean =>
  typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2002";

export async function GET(
  request: Request,
  ctx: { params: Promise<{ loop: string }> },
): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const { loop } = await ctx.params;
  if (!isLoopId(loop)) return json({ error: "unknown_loop" }, 404);
  return json(await readLoopConfig(loop));
}

export async function PUT(
  request: Request,
  ctx: { params: Promise<{ loop: string }> },
): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const { loop } = await ctx.params;
  if (!isLoopId(loop)) return json({ error: "unknown_loop" }, 404);
  if (!auth.profile.departments.includes(DEPARTMENT[loop])) return json({ error: "forbidden" }, 403);

  const raw = await request.json().catch(() => undefined);
  const shape = putLoopConfigSchema.safeParse(raw);
  if (!shape.success)
    return json(
      { error: "bad_request", details: shape.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) },
      400,
    );
  const v = validateConfig(loop, shape.data.config);
  if (!v.ok) return json({ error: "bad_request", details: v.errors }, 400);

  // The rules nobody may break from the app (outreach: no first WhatsApp to schools, a daily cap of ten at most).
  const refused = guardConfig(loop, v.config, (await readLoopConfig(loop)).config);
  if (refused) return json(refused.error === "daily_cap_too_high" ? { error: refused.error, max: refused.max } : { error: refused.error }, refused.status);

  const { baseVersion } = shape.data;
  const conflict = async () => json({ error: "version_conflict", current: await readLoopConfig(loop) }, 409);
  try {
    if (baseVersion === 0) {
      await db.loopConfig.create({
        data: { loop, version: 1, config: v.config, updatedBy: auth.login },
      });
    } else {
      const { count } = await db.loopConfig.updateMany({
        where: { loop, version: baseVersion },
        data: { version: baseVersion + 1, config: v.config, updatedBy: auth.login },
      });
      if (count === 0) return conflict();
    }
  } catch (e) {
    if (isUnique(e)) return conflict();
    throw e;
  }
  return json(await readLoopConfig(loop));
}
