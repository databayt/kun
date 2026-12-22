// One line for one school's first message. Any sales machine.
// GET ?companyId= → {companyId, line, by, locked, price: {ar, en}}
// PUT {companyId, line} → {ok, line, by} | 400 why | 409 locked; "" clears it.
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { twentyFromEnv, validCompanyId } from "@/lib/machine/sales";
import { lineNoteSchema, readLineNote, writeLineNote } from "@/lib/machine/sales-line-note";
import { crmFailure, salesAuth } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const companyId = new URL(request.url).searchParams.get("companyId") ?? "";
  if (!validCompanyId(companyId)) return json({ error: "bad_request" }, 400);
  try {
    return json(await readLineNote(twentyFromEnv(), companyId));
  } catch (e) {
    return crmFailure(e);
  }
}

export async function PUT(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, lineNoteSchema);
  if (isResponse(body)) return body;
  try {
    const r = await writeLineNote(twentyFromEnv(), body.companyId, body.line, auth.login);
    return r.ok ? json(r) : json({ error: r.error }, r.status);
  } catch (e) {
    return crmFailure(e);
  }
}
