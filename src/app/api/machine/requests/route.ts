// POST /api/machine/requests {type, payload} — ask Abdout for an errand (idempotent per login+type+workspace while open).
// GET  /api/machine/requests — my requests; ?runnable=1 (engine rights only) — approved, not done: the errand runner's queue.
import { db } from "@/lib/db";
import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { requestCreateSchema } from "@/lib/machine/contract";
import type { RequestCreateResponse, RequestListResponse } from "@/lib/machine/contract";
import { allProfiles } from "@/lib/machine/profiles";
import { OPEN_STATUSES, isEngine, requestText, toRequest, workspaceOf } from "@/lib/machine/requests";
import type { RequestRow } from "@/lib/machine/requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, requestCreateSchema);
  if (isResponse(body)) return body;
  const workspace = workspaceOf(body.type, body.payload);
  const open = await db.machineRequest.findFirst({
    where: { login: auth.login, type: body.type, workspace, status: { in: OPEN_STATUSES } },
    orderBy: { createdAt: "desc" },
  });
  if (open) return json({ request: toRequest(open as RequestRow), created: false } satisfies RequestCreateResponse);
  const row = await db.machineRequest.create({
    data: { login: auth.login, type: body.type, workspace, payload: body.payload as never },
  });
  // Abdout's "For you": a machine message to every engine login. Best effort - the request already exists.
  const text = requestText(auth.login, body.type, workspace);
  await Promise.all(
    allProfiles()
      .filter((p) => p.engine === true)
      .map((p) =>
        db.machineMessage
          .create({ data: { toLogin: p.login, fromLogin: auth.login, kind: "request", body: { text, requestId: row.id } } })
          .catch(() => undefined),
      ),
  );
  return json({ request: toRequest(row as RequestRow), created: true } satisfies RequestCreateResponse);
}

export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  if (new URL(request.url).searchParams.get("runnable") === "1") {
    if (!isEngine(auth.profile)) return json({ error: "forbidden" }, 403);
    const rows = await db.machineRequest.findMany({ where: { status: "approved" }, orderBy: { createdAt: "asc" }, take: 50 });
    return json({ requests: rows.map((r) => toRequest(r as RequestRow)) } satisfies RequestListResponse);
  }
  const rows = await db.machineRequest.findMany({ where: { login: auth.login }, orderBy: { createdAt: "desc" }, take: 50 });
  return json({ requests: rows.map((r) => toRequest(r as RequestRow)) } satisfies RequestListResponse);
}
