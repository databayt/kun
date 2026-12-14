import { authenticate, isResponse, json } from "@/lib/machine/auth";
import { FILMS_BODY_MAX_BYTES, filmsBodySchema } from "@/lib/machine/films";
import { loadFilms, saveFilms } from "@/lib/machine/films-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/machine/films — the app's film summaries (kun#449), stored for the calling machine, replacing its last post. */
export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const text = await request.text().catch(() => "");
  if (new TextEncoder().encode(text).length > FILMS_BODY_MAX_BYTES) return json({ error: "too_large" }, 413);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const parsed = filmsBodySchema.safeParse(raw);
  if (!parsed.success) return json({ error: "bad_request" }, 400);
  await saveFilms(auth.login, parsed.data);
  return json({ ok: true, count: parsed.data.films.length });
}

/** GET /api/machine/films — every machine's films, merged; the newest post wins per film. */
export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  return json({ films: await loadFilms() });
}
