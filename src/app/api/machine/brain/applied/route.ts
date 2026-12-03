// POST /api/machine/brain/applied {id, sha} — engine rights (the Mac): an accepted proposal is in git at `sha`.
import { db } from "@/lib/db";
import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { appliedSchema, toProposal } from "@/lib/machine/brain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  if (auth.profile.engine !== true) return json({ error: "forbidden" }, 403);
  const body = await readBody(request, appliedSchema);
  if (isResponse(body)) return body;
  const r = await db.brainProposal.updateMany({
    where: { id: body.id, status: "accepted" },
    data: { status: "applied", appliedSha: body.sha },
  });
  if (r.count === 0) return json({ error: "not_accepted" }, 409);
  const row = await db.brainProposal.findUniqueOrThrow({ where: { id: body.id } });
  return json({ proposal: toProposal(row, auth.profile) });
}
