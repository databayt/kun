/**
 * Team clips through OpenRouter (kun#624, D-20261230-clip-lane-cap).
 *
 * A clip is a job: start it, ask how it is going, fetch the file. The client keeps a signed ticket between the calls, so
 * a computer that sleeps in the middle loses nothing it paid for and the server needs no table of jobs.
 *
 * Money: integer micro-dollars in FrontSpend, beside the pictures' rows and apart from them. The team's month is
 * `clip:YYYY-MM`, each login's day `clipday:YYYY-MM-DD:<login>`. The list price and some room are held before the call
 * and replaced by `usage.cost` once, by whichever request first sees the end: `clipdone:<job>` is a row that can be
 * claimed one time. A clip nobody asks about keeps its hold, so an error counts too much and never too little.
 * No prompt, frame or upstream message is logged (a message can echo the prompt).
 *
 * Everything outside this file is injected (fetch, store, env, clock) so the tests run with no key and no database.
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { ClipError, ClipModel, ClipRatio, ClipRequest, ClipStarted, ClipState } from "./contract";
import type { Env, FrontStore } from "./front";
import { IMAGE_FEE, imageCostMicro, imageFailure, referenceTypes } from "./image";

export const CLIP_URL = "https://openrouter.ai/api/v1/videos";
export const CLIP_TIMEOUT_MS = 60_000;
/** Clips per login per UTC day. */
export const CLIP_DAILY_CALLS = 40;
/** The most the cap may ever be (D-20261230-clip-lane-cap). */
export const CLIP_CAP_MAX_USD = 25;
/** Room above the list price, for a price that moved since it was read. */
const ROOM = 1.15;

interface Model {
  id: string;
  seconds: readonly number[];
  ratios: readonly ClipRatio[];
  resolution: string;
  /** USD a second: silent, and with the model's own sound (null: it has none). */
  silent: number;
  sound: number | null;
  /** 1080p, silent and with sound alike, or null when it is not offered. */
  fine: number | null;
  /** The model can be told what to end on. */
  last: boolean;
}
/** Seedance is billed by video tokens, width x height x 24 frames / 1024 a second: this is dollars a second at that size. */
export const perSecond = (width: number, height: number, usdPerToken: number): number => ((width * height * 24) / 1024) * usdPerToken;
const span = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** What each name buys. Shapes and list prices: openrouter.ai/api/v1/videos/models, read 2026-12-30. */
export const CLIPS: Record<ClipModel, Model> = {
  seedance: { id: "bytedance/seedance-2.6", seconds: span(4, 30), ratios: ["16:9", "9:16", "1:1"], resolution: "720p", silent: perSecond(1280, 720, 0.0000117), sound: perSecond(1280, 720, 0.0000117), fine: perSecond(1920, 1080, 0.0000128), last: true },
  "seedance-flash": { id: "bytedance/seedance-2.6-flash", seconds: span(4, 30), ratios: ["16:9", "9:16", "1:1"], resolution: "720p", silent: perSecond(1280, 720, 0.0000047), sound: perSecond(1280, 720, 0.0000047), fine: perSecond(1920, 1080, 0.0000042), last: true },
  wan: { id: "alibaba/wan-3.0", seconds: span(2, 30), ratios: ["16:9", "9:16", "1:1"], resolution: "720p", silent: 0.1, sound: 0.1, fine: 0.2, last: true },
  hailuo: { id: "minimax/hailuo-3-max", seconds: span(5, 15), ratios: ["16:9", "9:16", "1:1"], resolution: "768p", silent: 0.08, sound: null, fine: null, last: true },
  veo: { id: "google/veo-3.1-lite", seconds: [4, 6, 8], ratios: ["16:9", "9:16"], resolution: "720p", silent: 0.03, sound: 0.05, fine: null, last: true },
};

export const clipKey = (env: Env): string => env.OPENROUTER_CLIP_API_KEY?.trim() ?? "";

/** The team's month, in micro-dollars: CLIP_CAP_USD may lower it, never raise it above CLIP_CAP_MAX_USD. */
export function clipCapMicro(env: Env): number {
  const raw = env.CLIP_CAP_USD?.trim();
  const n = raw ? Number(raw) : CLIP_CAP_MAX_USD;
  const usd = Number.isFinite(n) ? n : CLIP_CAP_MAX_USD;
  return Math.max(0, Math.floor(Math.min(usd, CLIP_CAP_MAX_USD) * 1e6));
}

/** Whether this model makes this clip at all. Asked before any money is held. */
export function clipFits(input: ClipRequest): boolean {
  const m = CLIPS[input.model];
  if (!m.seconds.includes(input.seconds) || !m.ratios.includes(input.ratio)) return false;
  if (input.sound && m.sound === null) return false;
  if (input.fine && m.fine === null) return false;
  // An end with no beginning is not something every provider takes.
  return !input.last || (m.last && input.first !== undefined);
}

/** Held before the call, card fee and room included. */
export function clipHoldMicro(input: ClipRequest): number {
  const m = CLIPS[input.model];
  const rate = input.fine ? (m.fine ?? 0) : input.sound ? (m.sound ?? 0) : m.silent;
  return Math.ceil(input.seconds * rate * 1e6 * IMAGE_FEE * ROOM);
}

/** The request as OpenRouter reads it, or null when a frame is no PNG, JPEG or WebP. */
export function clipBody(input: ClipRequest): Record<string, unknown> | null {
  const m = CLIPS[input.model];
  const frames = [
    { b64: input.first, frame_type: "first_frame" },
    { b64: input.last, frame_type: "last_frame" },
  ].filter((f): f is { b64: string; frame_type: string } => f.b64 !== undefined);
  const types = referenceTypes(frames.map((f) => f.b64));
  if (!types) return null;
  return {
    model: m.id,
    prompt: input.prompt,
    duration: input.seconds,
    aspect_ratio: input.ratio,
    resolution: input.fine ? "1080p" : m.resolution,
    // Left unset, some models add sound and charge for it. A model with none is not sent the word.
    ...(m.sound === null ? {} : { generate_audio: input.sound === true }),
    ...(frames.length ? { frame_images: frames.map((f, i) => ({ type: "image_url", image_url: { url: `data:${types[i]};base64,${f.b64}` }, frame_type: f.frame_type })) } : {}),
    provider: { data_collection: "deny" },
  };
}

/** The address the provider named, when it is the provider's own: the key is sent there. Otherwise the documented one. */
const pollUrl = (said: unknown, job: string) => (typeof said === "string" && /^https:\/\/([a-z]+\.)?openrouter\.ai\/api\/v1\/videos\/[\w%-]+$/.test(said) ? said : `${CLIP_URL}/${encodeURIComponent(job)}`);

interface Ticket {
  job: string;
  login: string;
  month: string;
  hold: number;
  /** Where to ask about the job. */
  at: string;
}
const sign = (key: string, text: string) => createHmac("sha256", key).update(`clip-ticket:${text}`).digest();

export function clipTicket(key: string, t: Ticket): string {
  const text = Buffer.from(JSON.stringify(t)).toString("base64url");
  return `${text}.${sign(key, text).toString("base64url")}`;
}

/** The ticket's content, or null when we did not sign it or it is somebody else's. */
export function readClipTicket(key: string, raw: string, login: string): Ticket | null {
  const [text, mac, more] = raw.split(".");
  if (!text || !mac || more !== undefined) return null;
  const given = Buffer.from(mac, "base64url");
  const ours = sign(key, text);
  if (given.length !== ours.length || !timingSafeEqual(given, ours)) return null;
  const t = JSON.parse(Buffer.from(text, "base64url").toString("utf8")) as Ticket;
  return t.login === login ? t : null;
}

export interface ClipDeps {
  env: Env;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  store: FrontStore;
  now: () => Date;
  log?: (line: Record<string, unknown>) => void;
}

export const CLIP_STATUS: Record<ClipError, number> = { bad_request: 400, refused: 422, cap: 429, daily: 429, unavailable: 503, failed: 502, gone: 410 };
type No = { ok: false; error: ClipError };
const say = (deps: ClipDeps, line: Record<string, unknown>) => (deps.log ?? ((l) => console.info("[clip]", JSON.stringify(l))))(line);

/** Start one clip. Never throws. */
export async function startClip(deps: ClipDeps, login: string, input: ClipRequest): Promise<ClipStarted | No> {
  const stop = (error: ClipError, extra: Record<string, unknown> = {}): No => (say(deps, { login, reason: error, ...extra }), { ok: false, error });
  const key = clipKey(deps.env);
  if (!key) return stop("unavailable");
  const body = clipFits(input) ? clipBody(input) : null;
  if (!body) return stop("bad_request");

  const hold = clipHoldMicro(input);
  const now = deps.now().toISOString();
  const month = `clip:${now.slice(0, 7)}`;
  const day = `clipday:${now.slice(0, 10)}:${login}`;
  const giveBackDay = () => deps.store.releaseDay(day).catch(() => undefined);
  try {
    if (!(await deps.store.reserveDay(day, CLIP_DAILY_CALLS))) return stop("daily");
  } catch {
    return stop("unavailable");
  }
  try {
    if (!(await deps.store.reserveMonth(month, hold, clipCapMicro(deps.env)))) {
      await giveBackDay();
      return stop("cap");
    }
  } catch {
    await giveBackDay();
    return stop("unavailable");
  }

  // One key for both tries: OpenRouter answers the second with the first one's receipt and makes no second clip.
  const init = {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify(body),
  };
  let res: Response | null = null;
  // 409: the first try is still being taken in, so the clip may exist. It is as unknown as a 5xx.
  const unknown = (r: Response | null) => !r || r.status >= 500 || r.status === 409;
  for (let n = 0; n < 2 && (res === null || res.status >= 500); n++) {
    res = await deps.fetch(CLIP_URL, { ...init, signal: AbortSignal.timeout(CLIP_TIMEOUT_MS) }).catch(() => null);
  }
  // The job may be running and billed, so the hold stays.
  if (!res || unknown(res)) return stop("failed", { hold, status: res?.status ?? 0 });
  if (!res.ok) {
    const error = imageFailure(res.status, await res.json().catch(() => null));
    await deps.store.adjustMonth(month, -hold).catch(() => undefined);
    await giveBackDay();
    return stop(error, { status: res.status });
  }
  const receipt = (await res.json().catch(() => null)) as { id?: unknown; polling_url?: unknown } | null;
  const job = receipt?.id;
  if (typeof job !== "string" || !job) return stop("failed", { hold, status: res.status });
  const id = CLIPS[input.model].id;
  say(deps, { login, reason: "started", job, model: id, seconds: input.seconds, hold });
  return { ok: true, ticket: clipTicket(key, { job, login, month, hold, at: pollUrl(receipt?.polling_url, job) }), model: id, holdMicroUsd: hold };
}

const ENDED = new Set(["failed", "cancelled", "expired"]);

/** How the clip is going; the first call that sees its end settles the money. Never throws. */
export async function clipState(deps: ClipDeps, login: string, raw: string): Promise<ClipState | No> {
  const key = clipKey(deps.env);
  if (!key) return { ok: false, error: "unavailable" };
  const t = readClipTicket(key, raw, login);
  if (!t) return { ok: false, error: "bad_request" };
  const res = await deps.fetch(t.at, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(CLIP_TIMEOUT_MS) }).catch(() => null);
  const reply = res?.ok ? ((await res.json().catch(() => null)) as { status?: unknown; usage?: { cost?: unknown } } | null) : null;
  // Not an end: the job is still there, and the client asks again.
  if (!reply) return { ok: false, error: "failed" };
  const status = String(reply.status);
  const done = status === "completed";
  if (!done && !ENDED.has(status)) return { ok: true, state: "running" };

  const cost = imageCostMicro(reply.usage?.cost);
  // A finished clip that does not say its price keeps the hold; one that failed and names no price was not billed.
  const real = cost ?? (done ? t.hold : 0);
  try {
    if (await deps.store.reserveDay(`clipdone:${t.job}`, 1)) {
      await deps.store.adjustMonth(t.month, real - t.hold);
      say(deps, { login, reason: status, job: t.job, cost: real, hold: t.hold });
    }
  } catch {
    // The hold stays: the month counts too much, never too little.
  }
  return { ok: true, state: done ? "done" : "failed", ...(cost === null ? {} : { costMicroUsd: cost }) };
}

/** The finished file, passed through as it comes. */
export async function clipFile(deps: ClipDeps, login: string, raw: string): Promise<Response | No> {
  const key = clipKey(deps.env);
  if (!key) return { ok: false, error: "unavailable" };
  const t = readClipTicket(key, raw, login);
  if (!t) return { ok: false, error: "bad_request" };
  const res = await deps.fetch(`${t.at}/content?index=0`, { headers: { authorization: `Bearer ${key}` } }).catch(() => null);
  if (res?.status === 410) return { ok: false, error: "gone" };
  if (!res?.ok || !res.body) return { ok: false, error: "failed" };
  const length = res.headers.get("content-length");
  return new Response(res.body, { headers: { "content-type": "video/mp4", "cache-control": "no-store", ...(length ? { "content-length": length } : {}) } });
}
