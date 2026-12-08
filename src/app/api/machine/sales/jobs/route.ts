// Every department's jobs ride this one path: any signed-in profile sees and requests only the jobs its departments and repos reach.
// GET    /api/machine/sales/jobs → {jobs, pushedAt, pending}: the states the Mac pushed and the requests waiting, for the jobs the caller sees (none = empty lists).
// GET    ?pending=1 (engine rights) → {requests}: every unexpired request, for the Mac.
// POST   {key, verb: run|pause|resume, confirm?} → {ok:true, request} | {ok:false, reason:"confirm", why}; the key must be in a department settings.json jobs the caller sees, else "unknown_job".
// DELETE {id} (engine) clears a request (the Mac does it before running it).   PUT {jobs:[…]} (engine) stores the states.
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { salesAuth, salesStore } from "@/lib/machine/sales-route";
import { clearRequest, deleteSchema, engineRequests, jobsView, putJobStates, putSchema, requestJob, requestSchema } from "@/lib/machine/sales-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const pending = new URL(request.url).searchParams.get("pending") === "1";
  const auth = await salesAuth(request, { engine: pending, any: true });
  if (isResponse(auth)) return auth;
  const store = salesStore();
  if (pending) return json({ requests: await engineRequests(store) });
  return json(await jobsView(store, auth.profile));
}

export async function POST(request: Request): Promise<Response> {
  const auth = await salesAuth(request, { any: true });
  if (isResponse(auth)) return auth;
  const body = await readBody(request, requestSchema);
  if (isResponse(body)) return body;
  const r = await requestJob(salesStore(), auth.profile, auth.login, body);
  return r.ok || r.reason === "confirm" ? json(r) : json({ error: r.reason }, 400);
}

export async function DELETE(request: Request): Promise<Response> {
  const auth = await salesAuth(request, { engine: true });
  if (isResponse(auth)) return auth;
  const body = await readBody(request, deleteSchema);
  if (isResponse(body)) return body;
  await clearRequest(salesStore(), body.id, auth.login);
  return json({ ok: true });
}

export async function PUT(request: Request): Promise<Response> {
  const auth = await salesAuth(request, { engine: true });
  if (isResponse(auth)) return auth;
  const body = await readBody(request, putSchema);
  if (isResponse(body)) return body;
  const doc = await putJobStates(salesStore(), body.jobs, auth.login);
  return json({ ok: true, pushedAt: doc.pushedAt, kept: doc.jobs.length });
}
