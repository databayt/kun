// Shared plumbing of the /api/machine/social/* routes: auth with a department check, and the core's result as a response.
import { authenticate, isResponse, json, type MachineAuth } from "./auth";
import { socialStatus } from "@/lib/social-core";
import type { Profile } from "./profiles";

/** Any machine whose departments include marketing may run the social pipeline (the web's contributor gate, for the app). */
export const canUseMarketing = (p: Profile): boolean => p.departments.includes("marketing");

/** The caller, or the Response to return: 401/429 from authenticate, 403 when the marketing department is missing. */
export async function socialAuth(request: Request): Promise<MachineAuth | Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  if (!canUseMarketing(auth.profile)) return json({ error: "forbidden" }, 403);
  return auth;
}

/** A core result as its response: 200 when ok, 400 for input or state, 500 when it failed inside. */
export function socialJson(result: { ok: boolean }): Response {
  return json(result, socialStatus(result));
}

/** The JSON body, or undefined when it is missing or malformed (the core's schema then answers 400). */
export async function rawBody(request: Request): Promise<unknown> {
  return request.json().catch(() => undefined);
}
