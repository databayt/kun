/**
 * The assistant's Claude lane: its own key, its own switch, its own monthly cap.
 *
 * Off until KUN_CHAT_ENABLED=1 and KUN_CHAT_ANTHROPIC_API_KEY are set. It never falls back to ANTHROPIC_API_KEY or to the
 * front layer's key: each lane is approved and capped by itself. The ledger is FrontSpend under this lane's own keys
 * (`chat-month:` / `chat-day:`), so the cap is one atomic statement and holds across isolates (see front-store.ts).
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Env, FrontStore, Usage } from "@/lib/machine/front";
import { classify, costMicro, estimateMicro } from "@/lib/machine/front";

/** Fixed, not an env setting: costMicro prices Haiku. */
export const CHAT_MODEL = "claude-haiku-5-5";
export const CHAT_MAX_TOKENS = 1200;
export const CHAT_CAP_DEFAULT_USD = 5;
export const CHAT_CAP_MAX_USD = 10;

export const chatKey = (env: Env): string => env.KUN_CHAT_ANTHROPIC_API_KEY?.trim() ?? "";
export const chatEnabled = (env: Env): boolean => env.KUN_CHAT_ENABLED === "1" && chatKey(env) !== "";

/** The month's cap in micro-dollars: KUN_CHAT_CAP_USD, default 5, never above 10. */
export function chatCapMicro(env: Env): number {
  const raw = env.KUN_CHAT_CAP_USD?.trim();
  const n = raw ? Number(raw) : CHAT_CAP_DEFAULT_USD;
  const usd = Number.isFinite(n) ? n : CHAT_CAP_DEFAULT_USD;
  return Math.max(0, Math.floor(Math.min(usd, CHAT_CAP_MAX_USD) * 1e6));
}

export type ChatMessage = Pick<Anthropic.Message, "content" | "stop_reason"> & { usage?: Usage | null };
export type CreateMessage = (params: Record<string, unknown>, opts: { timeout: number }) => Promise<ChatMessage>;

let client: Anthropic | null = null;
export function chatCreate(env: Env): CreateMessage | null {
  if (!chatEnabled(env)) return null;
  // Pinned in production so a stray ANTHROPIC_BASE_URL cannot receive the key; a local run may point at a stub.
  const baseURL = env.NODE_ENV === "production" ? "https://api.anthropic.com" : undefined;
  client ??= new Anthropic({ apiKey: chatKey(env), authToken: null, baseURL, maxRetries: 0 });
  const c = client;
  // output_config is not in SDK 0.68's types yet; the API reads it.
  return (params, opts) => c.messages.create(params as unknown as Anthropic.MessageCreateParamsNonStreaming, opts);
}

export type Spent = { ok: true; message: ChatMessage } | { ok: false; why: "capped" | "ledger" | "api" };

/** One model call behind the month's cap: hold a worst case, call, then replace the hold with the real cost. */
export async function spend(deps: { create: CreateMessage; store: FrontStore; cap: number; now: Date }, params: Record<string, unknown>, timeout: number): Promise<Spent> {
  const key = `chat-month:${deps.now.toISOString().slice(0, 7)}`;
  const estimate = estimateMicro(new TextEncoder().encode(JSON.stringify(params)).length);
  try {
    if (!(await deps.store.reserveMonth(key, estimate, deps.cap))) return { ok: false, why: "capped" };
  } catch {
    return { ok: false, why: "ledger" };
  }
  const settle = (actual: number) => deps.store.adjustMonth(key, actual - estimate).catch(() => undefined);
  try {
    const message = await deps.create(params, { timeout });
    if (message.usage) await settle(costMicro(message.usage));
    return { ok: true, message };
  } catch (error) {
    const f = classify(error);
    if (f.released) await settle(0);
    if (f.reason === "billing") await deps.store.closeMonth(key).catch(() => undefined);
    console.warn(`[chatbot] model call failed: ${f.reason} ${f.status ?? ""}`);
    return { ok: false, why: "api" };
  }
}
