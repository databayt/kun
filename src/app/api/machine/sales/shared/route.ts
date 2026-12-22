// The documents both computers share. All of it needs the run right.
// GET → {docs: [{name, version}]}   GET ?name= → {name, version, value} | 404
// PUT {name, value, base} → {ok, version} | 409 stale | 409 no_lease | 400 contacts
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { canPush } from "@/lib/machine/sales";
import { salesAuth, salesStore } from "@/lib/machine/sales-route";
import { holdsLease } from "@/lib/machine/sales-runner";
import { docsDb } from "@/lib/machine/sales-runner-db";
import { listDocs, putDoc, putSchema, readDoc, validDocName } from "@/lib/machine/sales-shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request, { run: true });
  if (isResponse(auth)) return auth;
  const name = new URL(request.url).searchParams.get("name");
  if (name === null) return json({ docs: await listDocs(docsDb()) });
  if (!validDocName(name)) return json({ error: "bad_request" }, 400);
  const doc = await readDoc(docsDb(), name);
  return doc ? json(doc) : json({ error: "not_found" }, 404);
}

export async function PUT(request: Request): Promise<Response> {
  const auth = await salesAuth(request, { run: true });
  if (isResponse(auth)) return auth;
  const body = await readBody(request, putSchema);
  if (isResponse(body)) return body;
  const leased = await holdsLease(salesStore(), auth.machineId);
  const r = await putDoc(docsDb(), { name: body.name, value: body.value, base: body.base }, auth.login, { leased, engine: canPush(auth.profile) });
  if (r.ok) return json(r);
  return json({ error: r.error, ...(r.error === "stale" ? { version: r.version } : {}) }, r.status);
}
