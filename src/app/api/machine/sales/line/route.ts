// GET  /api/machine/sales/line → {line: {paused, dailyCap, quietStart, quietEnd, tz, stoppedWaves}} from the hogwarts line.
// POST /api/machine/sales/line {action: pause|resume|stopWave|startWave|setCap, wave?, cap?} → the line as it is after.
// Any machine with the sales department; the line's secret stays on this side (SALES_LINE_SECRET, SALES_LINE_URL).
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { lineActionSchema, lineFromEnv, lineRest, normalizeLine } from "@/lib/machine/sales-line";
import { lineFailure, salesAuth } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  try {
    return json({ line: normalizeLine(await lineRest(lineFromEnv(), "GET", "line")) });
  } catch (e) {
    return lineFailure(e);
  }
}

export async function POST(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, lineActionSchema);
  if (isResponse(body)) return body;
  try {
    const cfg = lineFromEnv();
    await lineRest(cfg, "POST", "line", body);
    return json({ ok: true, line: normalizeLine(await lineRest(cfg, "GET", "line")) });
  } catch (e) {
    return lineFailure(e);
  }
}
