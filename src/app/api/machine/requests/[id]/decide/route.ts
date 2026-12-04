// POST /api/machine/requests/:id/decide {decision: approve|decline, note?} — a lead (or engine rights) decides a pending request.
import { db } from "@/lib/db";
import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { requestDecideSchema } from "@/lib/machine/contract";
import { canDecideRequest, nextRequestStatus, toRequest } from "@/lib/machine/requests";
import type { RequestRow } from "@/lib/machine/requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  if (!canDecideRequest(auth.profile)) return json({ error: "forbidden" }, 403);
  const body = await readBody(request, requestDecideSchema);
  if (isResponse(body)) return body;
  const { id } = await ctx.params;
  const row = await db.machineRequest.findUnique({ where: { id } });
  if (!row) return json({ error: "not_found" }, 404);
  const status = nextRequestStatus(row.status, body.decision);
  if (!status) return json({ error: "not_pending" }, 409);
  // updateMany on status keeps two leads' simultaneous decisions from both winning.
  const r = await db.machineRequest.updateMany({
    where: { id, status: "pending" },
    data: { status, decidedBy: auth.login, note: body.note ?? null },
  });
  if (r.count === 0) return json({ error: "not_pending" }, 409);
  const updated = await db.machineRequest.findUniqueOrThrow({ where: { id } });
  return json({ request: toRequest(updated as RequestRow) });
}
