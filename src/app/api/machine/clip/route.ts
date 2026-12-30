import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { CLIP_STATUS, clipFile, clipState, startClip } from "@/lib/machine/clip";
import type { ClipDeps } from "@/lib/machine/clip";
import { clipRequestSchema } from "@/lib/machine/contract";
import { prismaFrontStore } from "@/lib/machine/front-store";
import { getProfile } from "@/lib/machine/profiles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const deps = (): ClipDeps => ({ env: process.env, fetch: (url, init) => fetch(url, init), store: prismaFrontStore, now: () => new Date() });

/** The login, or the answer that ends the request. Any GitHub account can register a computer: the team's money needs a profile. */
async function member(request: Request): Promise<string | Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  return getProfile(auth.login) ? auth.login : json({ error: "unavailable" }, CLIP_STATUS.unavailable);
}

/** POST /api/machine/clip — start one clip through OpenRouter, under the team's monthly cap (kun#624). */
export async function POST(request: Request) {
  const login = await member(request);
  if (isResponse(login)) return login;
  const input = await readBody(request, clipRequestSchema);
  if (isResponse(input)) return input;
  const result = await startClip(deps(), login, input);
  return result.ok ? json(result, 202) : json({ error: result.error }, CLIP_STATUS[result.error]);
}

/** GET /api/machine/clip?ticket=… — how it is going; with &file=1, the finished file. */
export async function GET(request: Request) {
  const login = await member(request);
  if (isResponse(login)) return login;
  const query = new URL(request.url).searchParams;
  const ticket = query.get("ticket") ?? "";
  const result = query.get("file") === "1" ? await clipFile(deps(), login, ticket) : await clipState(deps(), login, ticket);
  if (result instanceof Response) return result;
  return result.ok ? json(result) : json({ error: result.error }, CLIP_STATUS[result.error]);
}
