// GET  /api/machine/sales/chats → {chats: [{companyId, phoneMasked, wave, stage, mode, lastAt, lastFrom, optedOut}]}.
// POST /api/machine/sales/chats {companyId, action: takeover|giveback} → {ok}. Any machine with the sales department.
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { chatActionSchema, lineFromEnv, lineRest, normalizeChats } from "@/lib/machine/sales-line";
import { lineFailure, salesAuth } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  try {
    return json({ chats: normalizeChats(await lineRest(lineFromEnv(), "GET", "chats")) });
  } catch (e) {
    return lineFailure(e);
  }
}

export async function POST(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, chatActionSchema);
  if (isResponse(body)) return body;
  try {
    await lineRest(lineFromEnv(), "POST", "chats", body);
    return json({ ok: true });
  } catch (e) {
    return lineFailure(e);
  }
}
