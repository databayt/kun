import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { frontRequestSchema } from "@/lib/machine/contract";
import type { FrontResponse } from "@/lib/machine/contract";
import { realCreate, runFront } from "@/lib/machine/front";
import { prismaFrontStore } from "@/lib/machine/front-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/machine/front — the chat's front layer (Jibril on Haiku). Body: { op, text, dept?, repo? }, nothing else is read:
 * the department list, prompts, schemas and model are the server's. Expected failures answer 200 { ok: false, reason }.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const input = await readBody(request, frontRequestSchema);
  if (isResponse(input)) return input;

  const env = process.env;
  const out: FrontResponse = await runFront(
    { env, create: () => realCreate(env), store: prismaFrontStore, now: () => new Date() },
    auth.login,
    input,
  );
  return json(out);
}
