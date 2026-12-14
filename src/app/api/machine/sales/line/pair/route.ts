// GET  /api/machine/sales/line/pair → {pair: {state, code, qr}}: whether a WhatsApp number is linked to the line.
// POST /api/machine/sales/line/pair {number?} → the QR to scan, or with a number the code to type on that phone.
// Linking a number decides who the line speaks as, so POST needs engine rights; reading needs sales.
// The number goes to the line and nowhere else: it is not stored or logged here.
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { lineFromEnv, lineRest, normalizePair, PAIR_TIMEOUT_MS, pairSchema } from "@/lib/machine/sales-line";
import { lineFailure, salesAuth } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  try {
    return json({ pair: normalizePair(await lineRest(lineFromEnv(), "GET", "line/pair")) });
  } catch (e) {
    return lineFailure(e);
  }
}

export async function POST(request: Request): Promise<Response> {
  const auth = await salesAuth(request, { engine: true });
  if (isResponse(auth)) return auth;
  const body = await readBody(request, pairSchema);
  if (isResponse(body)) return body;
  try {
    return json({ pair: normalizePair(await lineRest(lineFromEnv(), "POST", "line/pair", body, fetch, PAIR_TIMEOUT_MS)) });
  } catch (e) {
    return lineFailure(e);
  }
}
