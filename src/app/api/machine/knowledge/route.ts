// POST /api/machine/knowledge {source, chunks, complete, keep?} — the Mac pushes the company knowledge (scripts/knowledge-sync.mjs).
// Engine rights only. Chunks upsert by (path, heading) when changed; with `complete` the source's other chunks are deleted.
import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { ingestSchema } from "@/lib/knowledge/ingest";
import { canPush } from "@/lib/machine/sales";
import { ingestChunks } from "@/lib/knowledge/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  if (!canPush(auth.profile)) return json({ error: "forbidden" }, 403);
  const body = await readBody(request, ingestSchema);
  if (isResponse(body)) return body;
  return json(await ingestChunks(body));
}
