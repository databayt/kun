import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { imageRequestSchema } from "@/lib/machine/contract";
import { prismaFrontStore } from "@/lib/machine/front-store";
import { IMAGE_STATUS, runImage } from "@/lib/machine/image";
import { getProfile } from "@/lib/machine/profiles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

/** POST /api/machine/image — one picture through OpenRouter, under the team's monthly cap (kun#613). */
export async function POST(request: Request) {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  // Any GitHub account can register a computer, so the team's money is only for people with a profile.
  if (!getProfile(auth.login)) return json({ error: "unavailable" }, IMAGE_STATUS.unavailable);
  const input = await readBody(request, imageRequestSchema);
  if (isResponse(input)) return input;
  const result = await runImage({ env: process.env, fetch: (url, init) => fetch(url, init), store: prismaFrontStore, now: () => new Date() }, auth.login, input);
  return result.ok ? json(result) : json({ error: result.error }, IMAGE_STATUS[result.error]);
}
