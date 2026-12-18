// GET /api/machine/words → { words: [{w, kind, also?}], at } — our proper names for the app's speech recognition. Private to the caller:
// client names appear only for a person who may use that CRM. Names are never logged.
import { authenticate, isResponse, json } from "@/lib/machine/auth";
import { allProfiles } from "@/lib/machine/profiles";
import { wordsFor } from "@/lib/machine/words";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  return json(await wordsFor(auth.profile, allProfiles()), 200, { "cache-control": "private, max-age=0" });
}
