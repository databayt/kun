// The report loop for a machine that has no judge key (kun#373). Kun's site holds the key and lets a signed-in machine of
// tech, support or ceo read the queue, decide, claim and record work. The server writes who did it: a machine cannot speak
// for another person, and cannot publish the loop's settings.
import type { MachineAuth } from "./auth";
import type { Profile } from "./profiles";

export const REPORT_SERVICE = "https://report.databayt.org/v1/";
const DEPARTMENTS = ["tech", "support", "ceo"];
const MAX_BODY = 200_000;
const ROUTES: readonly [method: string, path: RegExp][] = [
  ["GET", /^(?:queue|loop|reports\/rp[0-9a-z]{10}(?:\/evidence\/\d)?)$/],
  ["POST", /^(?:loop\/(?:pause|work)|claims(?:\/release)?|reports\/rp[0-9a-z]{10}\/decision)$/],
];

// The opened-issue queue (kun#630) is another right: a computer that takes issues may not read what users reported.
const QUEUE: typeof ROUTES = [
  ["GET", /^issues$/],
  ["POST", /^issues\/(?:next|state)$/],
];

export const canJudge = (p: Profile): boolean => p.departments.some((d) => DEPARTMENTS.includes(d));

export const allowed = (method: string, path: string): boolean =>
  ROUTES.some(([m, re]) => m === method && re.test(path));
const inQueue = (method: string, path: string): boolean =>
  QUEUE.some(([m, re]) => m === method && re.test(path));

/** Claims belong to one computer, so two computers of one person do not both hold a claim; the rest names the person, or "auto". */
export function signed(path: string, body: Record<string, unknown>, who: Pick<MachineAuth, "login" | "machineId">): Record<string, unknown> {
  if (path.startsWith("claims") || path.startsWith("issues/")) {
    const id = who.machineId.replace(/[^A-Za-z0-9]/g, "").slice(-8);
    return { ...body, by: `${who.login.slice(0, 30)}-${id}` };
  }
  if (path === "loop/work") return { ...body, ...("by" in body ? { by: body.by === null ? null : who.login } : {}) };
  return { ...body, by: body.by === "auto" ? "auto" : who.login };
}

const no = (error: string, status: number) =>
  Response.json({ error }, { status, headers: { "cache-control": "no-store" } });

export async function forward(
  request: Request,
  segments: string[],
  who: MachineAuth,
  key = process.env.REPORT_JUDGE_KEY,
  send: typeof fetch = fetch,
): Promise<Response> {
  const path = segments.join("/");
  if (inQueue(request.method, path)) {
    // everybody who judges reports sees the list; only a named computer takes from it
    if (!who.profile.queueRun && !(request.method === "GET" && canJudge(who.profile))) return no("forbidden", 403);
  } else {
    if (!canJudge(who.profile)) return no("forbidden", 403);
    if (!allowed(request.method, path)) return no("not_found", 404);
  }
  if (!key) return no("not_configured", 503);
  const url = new URL(path, REPORT_SERVICE);
  const init: RequestInit = { method: request.method, headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(path === "issues/next" ? 40_000 : 20_000) }; // the service holds `next` open for up to 25 s
  if (request.method === "GET") {
    for (const [k, v] of new URL(request.url).searchParams) if (k === "after" || k === "waiting") url.searchParams.set(k, v);
  } else {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return no("too_large", 413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return no("bad_request", 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return no("bad_request", 400);
    init.headers = { ...init.headers, "content-type": "application/json" };
    init.body = JSON.stringify(signed(path, body as Record<string, unknown>, who));
  }
  const r = await send(url, init).catch(() => null);
  if (!r) return no("unreachable", 502);
  // a refused key is this site's mistake: a 401 would make the app think its own token is dead
  if (r.status === 401) return no("not_configured", 503);
  const headers = new Headers({ "cache-control": "no-store", "x-content-type-options": "nosniff" });
  for (const h of ["content-type", "content-length"]) if (r.headers.get(h)) headers.set(h, r.headers.get(h)!);
  return new Response(r.body, { status: r.status, headers });
}
