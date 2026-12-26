/**
 * Team pictures through OpenRouter (kun#613, D-20261226-openrouter-image-cap).
 *
 * The key lives only here. The client sends a prompt and a shape; the model, the quality and the cap are the server's.
 *
 * Money: integer micro-dollars. The team's month (`img:YYYY-MM`) and each login's day (`imgday:YYYY-MM-DD:<login>`) are
 * rows of FrontSpend, through the front layer's store. A ceiling is held before the call and replaced by `usage.cost`
 * after it. It is given back only when the provider answered with an error, which OpenRouter does not bill; on a timeout
 * or a reply we cannot read, it stays.
 * The prompt and the picture are never logged or stored, and neither is an upstream error message (it can echo the prompt).
 *
 * Everything outside this file is injected (fetch, store, env, clock) so the tests run with no key and no database.
 */
import type { ImageError, ImageMediaType, ImageRequest, ImageResponse } from "./contract";
import type { Env, FrontStore } from "./front";

export const IMAGE_URL = "https://openrouter.ai/api/v1/images";
export const IMAGE_MODEL = "openai/gpt-image-2.6-sunburst";
/** OpenAI's table puts "high" at about $0.04 to $0.05 a picture on this model; "max" is four times that. */
export const IMAGE_QUALITY = "high";
export const IMAGE_TIMEOUT_MS = 150_000;
/** Pictures per login per UTC day. */
export const IMAGE_DAILY_CALLS = 10;
/** The most the cap may ever be (D-20261226-openrouter-image-cap). */
export const IMAGE_CAP_MAX_USD = 20;
/** OpenRouter's card fee: a dollar of usage costs this many dollars of credit bought. */
export const IMAGE_FEE = 1.055;
/** One picture's output at the dearest quality we know of ($0.21) and some room. */
const PICTURE_CEILING_MICRO = 250_000;
/** Text input, USD per million tokens = micro-dollars per token; a token is never shorter than a byte. */
const INPUT_MICRO_PER_BYTE = 5;

export const imageKey = (env: Env): string => env.OPENROUTER_IMAGE_API_KEY?.trim() ?? "";
export const imageModel = (env: Env): string => env.OPENROUTER_IMAGE_MODEL?.trim() || IMAGE_MODEL;

/** The team's month, in micro-dollars: IMAGE_CAP_USD may lower it, never raise it above 20. */
export function imageCapMicro(env: Env): number {
  const raw = env.IMAGE_CAP_USD?.trim();
  const n = raw ? Number(raw) : IMAGE_CAP_MAX_USD;
  const usd = Number.isFinite(n) ? n : IMAGE_CAP_MAX_USD;
  return Math.max(0, Math.floor(Math.min(usd, IMAGE_CAP_MAX_USD) * 1e6));
}

/** Held before the call, card fee included. */
export function imageEstimateMicro(prompt: string): number {
  return Math.ceil((PICTURE_CEILING_MICRO + new TextEncoder().encode(prompt).length * INPUT_MICRO_PER_BYTE) * IMAGE_FEE);
}

/** `usage.cost` (USD) as counted micro-dollars, or null when the reply does not say. */
export function imageCostMicro(cost: unknown): number | null {
  return typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? Math.ceil(cost * 1e6 * IMAGE_FEE) : null;
}

export function imageBody(model: string, input: ImageRequest): Record<string, unknown> {
  return {
    model,
    prompt: input.prompt,
    n: 1,
    aspect_ratio: input.ratio ?? "1:1",
    // Left unset, OpenAI picks the quality and so the price. Other makers do not all take the word.
    ...(model.startsWith("openai/") ? { quality: IMAGE_QUALITY } : {}),
    response_format: "b64_json",
    provider: { data_collection: "deny" },
  };
}

const TYPES: ImageMediaType[] = ["image/png", "image/jpeg", "image/webp"];

/** The reply's media_type can be missing: the first bytes say what it is. */
function mediaTypeOf(b64: string, said: unknown): ImageMediaType | null {
  if (b64.startsWith("iVBOR")) return "image/png";
  if (b64.startsWith("/9j/")) return "image/jpeg";
  if (b64.startsWith("UklGR")) return "image/webp";
  return TYPES.find((t) => t === said) ?? null;
}

/** What a non-2xx answer means. `body` is OpenRouter's `{ error: { message, metadata } }`, or anything at all. */
export function imageFailure(status: number, body: unknown): ImageError {
  const error = (body as { error?: { message?: unknown; metadata?: Record<string, unknown> } } | null)?.error;
  const meta = error?.metadata ?? {};
  // The key's own limit, or a workspace budget: the month is spent. An in-flight budget is transient, not that.
  if (status === 403 && /key_limit|_budget/.test(String(meta.limit_source ?? ""))) return "cap";
  if (
    (status === 400 || status === 403 || status === 422) &&
    (Array.isArray(meta.reasons) ||
      /content_policy|refusal|moderation|safety/i.test(`${String(meta.error_type ?? "")} ${String(meta.provider_code ?? "")} ${String(error?.message ?? "")}`))
  )
    return "refused";
  if (status === 402) return meta.limit_source === "openrouter_in_flight_budget" ? "failed" : "unavailable";
  if (status === 401 || status === 404 || status === 503) return "unavailable";
  return "failed";
}

export type ImageFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface ImageDeps {
  env: Env;
  fetch: ImageFetch;
  store: FrontStore;
  now: () => Date;
  log?: (line: Record<string, unknown>) => void;
}

export const IMAGE_STATUS: Record<ImageError, number> = { bad_request: 400, cap: 429, daily: 429, refused: 422, unavailable: 503, failed: 502 };

export type ImageResult = ImageResponse | { ok: false; error: ImageError };

interface Reply {
  data?: { b64_json?: unknown; media_type?: unknown }[];
  usage?: { cost?: unknown };
}

/** One picture. Never throws. */
export async function runImage(deps: ImageDeps, login: string, input: ImageRequest): Promise<ImageResult> {
  const started = Date.now();
  const log = deps.log ?? ((l) => console.info("[image]", JSON.stringify(l)));
  const note = (reason: string, extra: Record<string, unknown> = {}) => log({ login, reason, ms: Date.now() - started, ...extra });
  const stop = (error: ImageError, extra?: Record<string, unknown>): ImageResult => (note(error, extra), { ok: false, error });

  const key = imageKey(deps.env);
  if (!key) return stop("unavailable");
  const model = imageModel(deps.env);
  const estimate = imageEstimateMicro(input.prompt);
  const now = deps.now().toISOString();
  const monthKey = `img:${now.slice(0, 7)}`;
  const dayKey = `imgday:${now.slice(0, 10)}:${login}`;

  try {
    if (!(await deps.store.reserveDay(dayKey, IMAGE_DAILY_CALLS))) return stop("daily");
  } catch {
    return stop("unavailable");
  }
  const giveBackDay = () => deps.store.releaseDay(dayKey).catch(() => undefined);
  try {
    if (!(await deps.store.reserveMonth(monthKey, estimate, imageCapMicro(deps.env)))) {
      await giveBackDay();
      return stop("cap");
    }
  } catch {
    await giveBackDay();
    return stop("unavailable");
  }
  const settle = (actual: number) => deps.store.adjustMonth(monthKey, actual - estimate).catch(() => undefined);

  let res: Response;
  try {
    res = await deps.fetch(IMAGE_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(imageBody(model, input)),
      signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
    });
  } catch {
    return stop("failed", { estimate }); // timed out or dropped: it may still be billed
  }
  if (!res.ok) {
    const error = imageFailure(res.status, await res.json().catch(() => null));
    await settle(0);
    await giveBackDay();
    return stop(error, { status: res.status });
  }

  let reply: Reply | null;
  try {
    reply = (await res.json()) as Reply | null;
  } catch {
    return stop("failed", { status: res.status, estimate });
  }
  const real = imageCostMicro(reply?.usage?.cost);
  if (real !== null) await settle(real);
  const cost = real ?? estimate;

  const picture = reply?.data?.[0];
  const b64 = picture?.b64_json;
  const mediaType = typeof b64 === "string" && b64 ? mediaTypeOf(b64, picture?.media_type) : null;
  if (!mediaType) return stop("failed", { status: res.status, cost });
  note("ok", { cost, model });
  return { ok: true, b64: b64 as string, mediaType, model, costMicroUsd: cost };
}
