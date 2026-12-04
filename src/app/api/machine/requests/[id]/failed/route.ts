// POST /api/machine/requests/:id/failed {note?} — the engine Mac's errand runner closes an approved request.
import { db } from "@/lib/db";
import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { requestFinishSchema } from "@/lib/machine/contract";
import { isEngine, nextRequestStatus, toRequest } from "@/lib/machine/requests";
import type { RequestRow } from "@/lib/machine/requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  if (!isEngine(auth.profile)) return json({ error: "forbidden" }, 403);
  const body = await readBody(request, requestFinishSchema);
  if (isResponse(body)) return body;
  const { id } = await ctx.params;
  const row = await db.machineRequest.findUnique({ where: { id } });
  if (!row) return json({ error: "not_found" }, 404);
  const status = nextRequestStatus(row.status, "failed");
  if (!status) return json({ error: "not_approved" }, 409);
  const r = await db.machineRequest.updateMany({
    where: { id, status: "approved" },
    data: { status, note: body.note ?? row.note, doneAt: new Date() },
  });
  if (r.count === 0) return json({ error: "not_approved" }, 409);
  const updated = await db.machineRequest.findUniqueOrThrow({ where: { id } });
  return json({ request: toRequest(updated as RequestRow) });
}
