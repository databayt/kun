// POST   /api/machine/sales/approve {wave} — records {wave, by, at} in the database (MachineKv); the Mac applies it (scripts/machine/sales-sync.mjs).
// GET    — the pending approvals (engine rights: the Mac).   DELETE {wave} — clears one once applied (engine rights).
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { addApproval, approveSchema, clearApproval, pendingApprovals } from "@/lib/machine/sales";
import { salesAuth, salesStore } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const store = salesStore();
  const body = await readBody(request, approveSchema);
  if (isResponse(body)) return body;
  const a = await addApproval(store, { wave: body.wave, by: auth.login, at: new Date().toISOString() });
  return json({ ok: true, approval: a });
}

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request, { engine: true });
  if (isResponse(auth)) return auth;
  const store = salesStore();
  return json({ approvals: await pendingApprovals(store) });
}

export async function DELETE(request: Request): Promise<Response> {
  const auth = await salesAuth(request, { engine: true });
  if (isResponse(auth)) return auth;
  const store = salesStore();
  const body = await readBody(request, approveSchema);
  if (isResponse(body)) return body;
  await clearApproval(store, body.wave, auth.login);
  return json({ ok: true });
}
