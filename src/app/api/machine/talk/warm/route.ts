import { authenticate, isResponse, json } from "@/lib/machine/auth";
import { warmBrief } from "@/lib/machine/talk-brief";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const plain = (v: unknown) => (typeof v === "string" && /^[\w.-]{1,64}$/.test(v) ? v : undefined);

/**
 * POST /api/machine/talk/warm — the Kun app calls it when a live conversation starts (kun#449): it opens the connection
 * and builds the short company brief for this person, department, repo and language, so the first turn finds it.
 * Body: { lang: "ar"|"en", dept?, repo?, sub?, block? }; the brief is per department and repo (sub and block are
 * searched per question, narrowest first: talk-place.ts). Answers { ok, ms }.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const raw = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const started = Date.now();
  const ok = await warmBrief(auth, { login: auth.login, lang: raw.lang === "en" ? "en" : "ar", dept: plain(raw.dept), repo: plain(raw.repo) });
  return json({ ok, ms: Date.now() - started });
}
