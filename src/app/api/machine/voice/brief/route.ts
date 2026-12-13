import { authenticate, isResponse, json, readBody } from "@/lib/machine/auth";
import { DEPARTMENTS } from "@/lib/machine/contract";
import { buildVoiceBrief, realVoiceBriefDeps } from "@/lib/machine/voice-brief";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  dept: z.enum(DEPARTMENTS).optional(),
  repo: z
    .string()
    .max(100)
    .regex(/^[\w.-]+$/)
    .optional(),
  lang: z.enum(["ar", "en"]),
  size: z.enum(["full", "short"]).default("full"),
});

/**
 * POST /api/machine/voice/brief — the company-brain briefing the app pastes into ChatGPT voice mode as the first message
 * (size "full"), or the short one the Haiku voice brain carries. Body: { dept?, repo?, lang, size? }. Members only.
 * Answers { brief, bytes, sections }. Secrets, emails and phone numbers are stripped.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const body = await readBody(request, bodySchema);
  if (body instanceof Response) return body;
  const { brief, sections } = await buildVoiceBrief(realVoiceBriefDeps(auth), { login: auth.login, ...body });
  return json({ brief, bytes: new TextEncoder().encode(brief).length, sections });
}
