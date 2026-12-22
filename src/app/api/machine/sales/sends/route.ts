// The claims: one row per school, lane and touch, so no school gets the same touch twice. Ids only.
// POST {action: claim|settle|clear}   (run right)   {action: "import"}  (the engine Mac)
// GET ?status=&since=<ISO> → {sends}, newest first  (any sales machine)
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { canPush } from "@/lib/machine/sales";
import { salesAuth, salesStore } from "@/lib/machine/sales-route";
import { MAX_SENDS, claimSend, clearSend, importSends, sendsSchema, settleSend, type SendStatus } from "@/lib/machine/sales-runner";
import { sendsDb } from "@/lib/machine/sales-runner-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUSES: readonly string[] = ["claimed", "sent", "failed"];

export async function POST(request: Request): Promise<Response> {
  const auth = await salesAuth(request, { run: true });
  if (isResponse(auth)) return auth;
  const body = await readBody(request, sendsSchema);
  if (isResponse(body)) return body;
  const db = sendsDb();
  if (body.action === "claim") {
    const r = await claimSend(db, salesStore(), auth, body);
    if (r.ok) return json(r);
    const { ok: _ok, ...why } = r;
    return json(why, 409);
  }
  if (body.action === "settle") {
    const done = await settleSend(db, auth, body.id, body.status, body.note);
    return done ? json({ ok: true }) : json({ error: "not_claimed" }, 409);
  }
  if (body.action === "clear") {
    const r = await clearSend(db, body.id);
    return r === "ok" ? json({ ok: true }) : json({ error: r }, r === "sent" ? 409 : 404);
  }
  if (!canPush(auth.profile)) return json({ error: "forbidden" }, 403);
  return json({ ok: true, added: await importSends(db, auth, body.rows) });
}

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  const q = new URL(request.url).searchParams;
  const status = q.get("status");
  const since = q.get("since");
  if ((status && !STATUSES.includes(status)) || (since && Number.isNaN(Date.parse(since)))) return json({ error: "bad_request" }, 400);
  const sends = await sendsDb().list({
    status: (status || undefined) as SendStatus | undefined,
    since: since ? new Date(since) : undefined,
    take: MAX_SENDS,
  });
  return json({ sends });
}
