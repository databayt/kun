// Suggestions for the words of Sales (the funnel texts and the openers). Nothing here changes what is sent: the owner's Mac accepts one.
// POST   {target, before, body, note?} → {ok, suggestion}   any machine with the sales department; one waiting suggestion per person and target.
// GET    → {suggestions}, newest first.
// PATCH  {id, state: "accepted"|"declined", reason?}        the owner's Mac only (403 otherwise); 409 when it is not waiting.
// DELETE {id}                                               its author while it waits, or the owner's Mac.
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { StoreBusy, getState } from "@/lib/machine/sales";
import { salesAuth, salesStore } from "@/lib/machine/sales-route";
import { addSuggestion, decideSchema, decideSuggestion, deleteSchema, deleteSuggestion, listSuggestions, suggestSchema, type Refusal } from "@/lib/machine/sales-words";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const refusal = (r: Refusal) => json({ error: r.error, ...(r.blank !== undefined ? { blank: r.blank } : {}) }, r.status);
/** A lost race that kept losing is a 503 the person can retry; anything else is rethrown. */
const busy = (e: unknown): Response => {
  if (e instanceof StoreBusy) return json({ error: "busy" }, 503, { "retry-after": "2" });
  throw e;
};

export async function POST(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, suggestSchema);
  if (isResponse(body)) return body;
  const store = salesStore();
  try {
    const variants = (await getState(store))?.variants ?? null;
    const r = await addSuggestion(store, body, auth.login, variants);
    return r.ok ? json({ ok: true, suggestion: r.suggestion }) : refusal(r);
  } catch (e) {
    return busy(e);
  }
}

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  return json({ suggestions: await listSuggestions(salesStore()) });
}

export async function PATCH(request: Request): Promise<Response> {
  const auth = await salesAuth(request, { engine: true });
  if (isResponse(auth)) return auth;
  const body = await readBody(request, decideSchema);
  if (isResponse(body)) return body;
  try {
    const r = await decideSuggestion(salesStore(), body.id, body.state, auth.login, body.reason);
    return r.ok ? json({ ok: true, suggestion: r.suggestion }) : refusal(r);
  } catch (e) {
    return busy(e);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, deleteSchema);
  if (isResponse(body)) return body;
  try {
    const r = await deleteSuggestion(salesStore(), body.id, auth.profile, auth.login);
    return r.ok ? json({ ok: true }) : refusal(r);
  } catch (e) {
    return busy(e);
  }
}
