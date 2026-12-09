// The Kun app's Sales > Mkan tabs (kun#317, machine#122): kun asks mkan's read-only feed with a shared bearer and passes the
// answer on. mkan masks (phones to three digits, first names only); kun only checks the shape and never adds a field.
export const MKAN_VIEWS = ["funnel", "viewings", "brokers"] as const;
export type MkanView = (typeof MKAN_VIEWS)[number];

export const isMkanView = (v: string): v is MkanView => (MKAN_VIEWS as readonly string[]).includes(v);

export type MkanFeed = { ok: true; body: unknown } | { ok: false; status: 502 | 503; error: "mkan_not_configured" | "mkan_unreachable" | "mkan_bad_answer" };

type Env = Record<string, string | undefined>;

/** Whether an answer has the shape its view promises: `rows` for all, plus `math` for the funnel. */
export function validFeed(view: MkanView, body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  const b = body as { rows?: unknown; math?: unknown };
  return Array.isArray(b.rows) && (view !== "funnel" || typeof b.math === "string");
}

export async function fetchMkanFeed(view: MkanView, env: Env = process.env, doFetch: typeof fetch = fetch): Promise<MkanFeed> {
  const token = (env.MKAN_MACHINE_TOKEN ?? "").trim();
  if (!token) return { ok: false, status: 503, error: "mkan_not_configured" };
  const base = (env.MKAN_URL ?? "").trim().replace(/\/+$/, "") || "https://mkan.sd";
  try {
    const res = await doFetch(`${base}/api/machine/${view}`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(10_000), cache: "no-store" });
    if (!res.ok) return { ok: false, status: 502, error: "mkan_unreachable" };
    const body: unknown = await res.json();
    return validFeed(view, body) ? { ok: true, body } : { ok: false, status: 502, error: "mkan_bad_answer" };
  } catch {
    return { ok: false, status: 502, error: "mkan_unreachable" };
  }
}
