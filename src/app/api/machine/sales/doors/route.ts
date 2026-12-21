// GET  /api/machine/sales/doors?weeks=8 → {ready, weeks: [{door, week, clicks, leads, answered, notAnswered, trials, paid}], open: [{id, door, ageMinutes}]}.
// POST /api/machine/sales/doors {id, answeredBy, stage?} → {ok}. Any machine with the sales department; hogwarts keeps the ledger.
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { doorAnswerSchema, doorWeeks, normalizeDoors } from "@/lib/machine/sales-doors";
import { lineFromEnv, lineRest } from "@/lib/machine/sales-line";
import { lineFailure, salesAuth } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const weeks = doorWeeks(new URL(request.url).searchParams.get("weeks"));
  try {
    return json(normalizeDoors(await lineRest(lineFromEnv(), "GET", `doors?weeks=${weeks}`)));
  } catch (e) {
    return lineFailure(e);
  }
}

export async function POST(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, doorAnswerSchema);
  if (isResponse(body)) return body;
  try {
    await lineRest(lineFromEnv(), "POST", "doors", body);
    return json({ ok: true });
  } catch (e) {
    return lineFailure(e);
  }
}
