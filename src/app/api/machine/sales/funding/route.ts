// GET /api/machine/sales/funding — the Funding & Programs board (Twenty, Databayt workspace) with the pushed wave marked in; any machine with the sales department.
// → {asOf, wave: {id, approved, programIds} | null, programs: [...]}; 503 {error:"crm_not_configured"} when the Worker has no TWENTY_DATABAYT_API_KEY.
import { isResponse, json } from "@/lib/machine/auth";
import { listPrograms, parseWave, twentyDatabaytFromEnv } from "@/lib/machine/funding";
import { getState } from "@/lib/machine/sales";
import { crmFailure, salesAuth, salesStore } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const cfg = twentyDatabaytFromEnv();
  if (!cfg.key) return json({ error: "crm_not_configured" }, 503);
  try {
    const state = await getState(salesStore());
    const wave = parseWave(state?.funding);
    const programs = await listPrograms(cfg, wave);
    return json({
      asOf: new Date().toISOString(),
      wave: wave ? { id: wave.id, approved: wave.approved, programIds: wave.programIds } : null,
      programs,
    });
  } catch (e) {
    return crmFailure(e);
  }
}
