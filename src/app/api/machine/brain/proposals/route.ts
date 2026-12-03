// POST /api/machine/brain/proposals {title, slug, type, body, department?} — a teammate proposes a fact for the company brain.
// GET — the caller's own proposals plus those they may decide, newest first (max 100). ?status=accepted with engine rights = the ones waiting for the Mac (scripts/machine/brain-sync.mjs).
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { MAX_LIST, hasSecret, proposeSchema, toProposal } from "@/lib/machine/brain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, proposeSchema);
  if (isResponse(body)) return body;
  if (hasSecret(body)) return json({ error: "secret" }, 422);
  const row = await db.brainProposal.create({
    data: {
      author: auth.login,
      department: body.department ?? auth.profile.department,
      slug: body.slug,
      title: body.title,
      type: body.type,
      body: body.body,
    },
  });
  return json({ proposal: toProposal(row, auth.profile) }, 201);
}

export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const status = new URL(request.url).searchParams.get("status");
  const { profile } = auth;
  if (status === "accepted" && profile.engine === true) {
    const rows = await db.brainProposal.findMany({ where: { status: "accepted" }, orderBy: { decidedAt: "asc" }, take: MAX_LIST });
    return json({ proposals: rows.map((r) => toProposal(r, profile)) });
  }
  // Own proposals, plus everything an engine login may decide, or the proposals of the departments a lead leads.
  const leads = profile.leadOf ?? [];
  const where: Prisma.BrainProposalWhereInput = profile.engine === true ? {} : { OR: [{ author: auth.login }, ...(leads.length ? [{ department: { in: leads } }] : [])] };
  const rows = await db.brainProposal.findMany({
    where: status ? { AND: [where, { status }] } : where,
    orderBy: { createdAt: "desc" },
    take: MAX_LIST,
  });
  return json({ proposals: rows.map((r) => toProposal(r, profile)) });
}
