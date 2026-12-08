// POST /api/machine/sales/state — the Mac pushes {today, wave, waves, metrics, variants} (each a JSON object or null); engine rights only.
// GET  — the stored state {today, wave, metrics, variants, pushedAt, pushedBy, pending: Approval[]}; any machine with the sales department.
import { isResponse, json } from "@/lib/machine/auth";
import { getState, makeState, pendingApprovals, putState, stateSchema, stateTooBig } from "@/lib/machine/sales";
import { salesAuth, salesStore } from "@/lib/machine/sales-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await salesAuth(request, { engine: true });
  if (isResponse(auth)) return auth;
  const store = salesStore();
  const raw = await request.json().catch(() => undefined);
  const parsed = stateSchema.safeParse(raw);
  if (!parsed.success) return json({ error: "bad_request" }, 400);
  if (stateTooBig(parsed.data)) return json({ error: "too_large" }, 413);
  const state = makeState(parsed.data, auth.login);
  await putState(store, state);
  return json({ ok: true, pushedAt: state.pushedAt });
}

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const store = salesStore();
  const [state, pending] = await Promise.all([getState(store), pendingApprovals(store)]);
  if (!state) return json({ error: "no_state" }, 404);
  return json({ ...state, pending });
}
