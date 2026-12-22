// The lease on outreach: which computer is sending now.
// POST {action: "take"} → {ok, until} | 409 held; {action: "release"} → {ok}   (run right)
// GET → {lease: {by, until} | null}                                             (any sales machine)
import { z } from "zod";
import { isResponse, json, readBody } from "@/lib/machine/auth";
import { StoreBusy } from "@/lib/machine/sales";
import { salesAuth, salesStore } from "@/lib/machine/sales-route";
import { readLease, releaseLease, takeLease } from "@/lib/machine/sales-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ action: z.enum(["take", "release"]) });

export async function POST(request: Request): Promise<Response> {
  const auth = await salesAuth(request, { run: true });
  if (isResponse(auth)) return auth;
  const body = await readBody(request, schema);
  if (isResponse(body)) return body;
  const store = salesStore();
  const locked = { ...store, mutate: store.mutate! };
  try {
    if (body.action === "release") {
      await releaseLease(locked, auth);
      return json({ ok: true });
    }
    const r = await takeLease(locked, auth);
    return r.ok ? json(r) : json({ error: "held", by: r.by, until: r.until }, 409);
  } catch (e) {
    if (e instanceof StoreBusy) return json({ error: "busy" }, 503, { "retry-after": "2" });
    throw e;
  }
}

export async function GET(request: Request): Promise<Response> {
  const auth = await salesAuth(request);
  if (isResponse(auth)) return auth;
  return json({ lease: await readLease(salesStore()) });
}
