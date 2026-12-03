// POST /api/machine/brain/decide {id, decision: accept|reject, reason?} — a lead (or engine rights) decides a pending proposal; the Mac applies accepted ones.
import { db } from "@/lib/db";
import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { canDecide, decideSchema, nextStatus, toProposal } from "@/lib/machine/brain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, decideSchema);
  if (isResponse(body)) return body;
  const row = await db.brainProposal.findUnique({ where: { id: body.id } });
  if (!row) return json({ error: "not_found" }, 404);
  if (!canDecide(auth.profile, row)) return json({ error: "forbidden" }, 403);
  const status = nextStatus(row.status, body.decision);
  if (!status) return json({ error: "not_pending" }, 409);
  // updateMany on status keeps two leads' simultaneous decisions from both winning.
  const r = await db.brainProposal.updateMany({
    where: { id: row.id, status: "pending" },
    data: { status, decidedBy: auth.login, decidedAt: new Date(), reason: body.reason ?? null },
  });
  if (r.count === 0) return json({ error: "not_pending" }, 409);
  const updated = await db.brainProposal.findUniqueOrThrow({ where: { id: row.id } });
  return json({ proposal: toProposal(updated, auth.profile) });
}
