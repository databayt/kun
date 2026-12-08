// Shared plumbing of the /api/machine/sales/crm/* routes: auth with the repo check, the answer for each result.
import { isResponse, json, type MachineAuth } from "./auth";
import { canUseCrm, type CrmRepo } from "./crm";
import { crmFailure, salesAuth } from "./sales-route";

export { crmFailure };

/** The caller, or the Response to return: the sales department AND the repo among their profile's repos, else 403. */
export async function crmAuth(request: Request, repo: CrmRepo): Promise<MachineAuth | Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  return canUseCrm(auth.profile, repo) ? auth : json({ error: "forbidden" }, 403);
}

/** A write result as its response: refusals the app handles (duplicate, similar, confirm, use_paid) are 200 bodies; not_allowed 403; bad_request 400. */
export function crmResult(r: { ok: boolean; reason?: string }): Response {
  if (r.ok || r.reason === "duplicate" || r.reason === "similar" || r.reason === "confirm" || r.reason === "use_paid") return json(r);
  return json({ error: r.reason ?? "bad_request" }, r.reason === "not_allowed" ? 403 : 400);
}
