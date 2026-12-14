// The Sales line and its chats (kun#339): the Machine app talks to kun, kun talks to the hogwarts line
// (SALES_LINE_URL, default https://balqalam.com) with the shared secret in `x-sales-key`. The secret and the
// upstream URL never leave this module; a person's phone arrives masked and is masked again here.
import { z } from "zod";
import { validCompanyId, validWave, type Fetch } from "./sales";

export const DEFAULT_LINE_URL = "https://balqalam.com";
const TIMEOUT_MS = 10_000;
export const MAX_CHATS = 500;
export const MAX_MESSAGES = 200;
const MAX_TEXT = 4000;

export interface LineConfig {
  key: string | undefined;
  base?: string | undefined;
}
export const lineFromEnv = (env: Record<string, string | undefined> = process.env): LineConfig => ({
  key: env.SALES_LINE_SECRET?.trim() || undefined,
  base: env.SALES_LINE_URL,
});

export class LineError extends Error {
  constructor(
    readonly code: "line_not_configured" | "line_unreachable" | "line_refused" | "not_found",
    readonly status: number,
  ) {
    super(code);
  }
}
const lineBase = (base: string | undefined): string => {
  const b = (base ?? "").trim().replace(/\/+$/, "");
  return b.startsWith("https://") ? b : DEFAULT_LINE_URL;
};

/** One call to the hogwarts line. Never logs or returns the key; an answer's body is not copied into an error. */
export async function lineRest(
  cfg: LineConfig,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  fetchFn: Fetch = fetch,
  timeoutMs: number = TIMEOUT_MS,
): Promise<unknown> {
  if (!cfg.key) throw new LineError("line_not_configured", 503);
  let res: Response;
  try {
    res = await fetchFn(`${lineBase(cfg.base)}/api/sales/${path}`, {
      method,
      headers: { "content-type": "application/json", "x-sales-key": cfg.key },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new LineError("line_unreachable", 502);
  }
  if (res.status === 404) throw new LineError("not_found", 404);
  if (!res.ok) throw new LineError("line_refused", 502);
  return res.json().catch(() => ({}));
}

// ---------------------------------------------------------------------------------------------
// What the app may ask
// ---------------------------------------------------------------------------------------------

/** The line itself refuses a cap past 500 (hogwarts /api/sales/line). */
export const MAX_CAP = 500;
export const lineActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pause") }),
  z.object({ action: z.literal("resume") }),
  z.object({ action: z.literal("stopWave"), wave: z.string().refine(validWave) }),
  z.object({ action: z.literal("startWave"), wave: z.string().refine(validWave) }),
  z.object({ action: z.literal("setCap"), cap: z.number().int().min(0).max(MAX_CAP) }),
]);
export type LineAction = z.infer<typeof lineActionSchema>;

export const chatActionSchema = z.object({
  companyId: z.string().refine(validCompanyId),
  action: z.enum(["takeover", "giveback"]),
});
export type ChatAction = z.infer<typeof chatActionSchema>;

/** Pairing makes the bridge do three calls, so it gets longer than a read (under the app's own 20 s). */
export const PAIR_TIMEOUT_MS = 18_000;
/** A number only asks for a typed code instead of a QR: international digits, no `+`. */
export const pairSchema = z.object({ number: z.string().regex(/^[1-9]\d{7,14}$/).optional() });

// ---------------------------------------------------------------------------------------------
// What the app may see: each answer is rebuilt field by field, so nothing the line adds later leaks through
// ---------------------------------------------------------------------------------------------

export interface LineState {
  paused: boolean;
  dailyCap: number;
  quietStart: string;
  quietEnd: string;
  tz: string;
  stoppedWaves: string[];
  sentToday: number;
}
export interface ChatRow {
  companyId: string;
  phoneMasked: string;
  wave: string;
  /** new | warm | discovery | handoff | stopped */
  stage: string;
  mode: "agent" | "human";
  lastAt: string;
  /** "in" (the school wrote last), "out" (the agent) or "human". */
  lastFrom: string;
  optedOut: boolean;
}
export interface ChatMessage {
  direction: string;
  text: string;
  by: string;
  status: string;
  createdAt: string;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown, max = 200): string => (typeof v === "string" ? v.slice(0, max) : typeof v === "number" ? String(v) : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** A phone the line already masked, masked again when a run of seven digits or more slipped through: only the last two stay. */
export function maskPhone(s: string): string {
  return s.replace(/\d{7,}/g, (d) => `${"•".repeat(d.length - 2)}${d.slice(-2)}`);
}

export function normalizeLine(raw: unknown): LineState {
  const r = obj(raw);
  const cap = Number(r.dailyCap);
  return {
    paused: r.paused === true,
    dailyCap: Number.isFinite(cap) && cap >= 0 ? Math.min(Math.floor(cap), MAX_CAP) : 0,
    quietStart: str(r.quietStart, 8),
    quietEnd: str(r.quietEnd, 8),
    tz: str(r.tz, 64),
    sentToday: Number.isFinite(Number(r.sentToday)) && Number(r.sentToday) >= 0 ? Math.floor(Number(r.sentToday)) : 0,
    stoppedWaves: list(r.stoppedWaves).filter((w): w is string => typeof w === "string" && validWave(w)).slice(0, 200),
  };
}

export function normalizeChats(raw: unknown): ChatRow[] {
  const rows = Array.isArray(raw) ? raw : list(obj(raw).chats);
  return rows
    .map(obj)
    .filter((c) => typeof c.companyId === "string" && validCompanyId(c.companyId))
    .slice(0, MAX_CHATS)
    .map((c) => ({
      companyId: c.companyId as string,
      phoneMasked: maskPhone(str(c.phoneMasked, 40)),
      wave: str(c.wave, 64),
      stage: str(c.stage, 32).toLowerCase(),
      mode: c.mode === "human" ? "human" : "agent",
      lastAt: str(c.lastAt, 40),
      lastFrom: str(c.lastFrom, 16),
      optedOut: c.optedOut === true,
    }));
}

export function normalizeMessages(raw: unknown): ChatMessage[] {
  const rows = Array.isArray(raw) ? raw : list(obj(raw).messages);
  return rows
    .map(obj)
    .slice(-MAX_MESSAGES)
    .map((m) => ({
      direction: str(m.direction, 16),
      text: str(m.text, MAX_TEXT),
      by: str(m.by, 64),
      status: str(m.status, 32),
      // The line names the time `at`; an older shape said `createdAt`.
      createdAt: str(m.createdAt ?? m.at, 40),
    }));
}

export type PairState = "open" | "close" | "connecting" | "missing" | "unknown";
export interface LinePair {
  state: PairState;
  /** The 8 characters typed on the phone, or "". */
  code: string;
  /** The QR as a `data:image/...` URL, or "". */
  qr: string;
}
const PAIR_STATES: readonly PairState[] = ["open", "close", "connecting", "missing"];
const MAX_QR = 40_000;

export function normalizePair(raw: unknown): LinePair {
  const r = obj(raw);
  const code = typeof r.pairingCode === "string" ? r.pairingCode.replace(/-/g, "") : "";
  const qr = typeof r.qrBase64 === "string" ? r.qrBase64 : "";
  return {
    state: PAIR_STATES.find((s) => s === r.state) ?? "unknown",
    code: /^[A-Za-z0-9]{8}$/.test(code) ? code.toUpperCase() : "",
    qr: qr.length <= MAX_QR && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(qr) ? qr : "",
  };
}
