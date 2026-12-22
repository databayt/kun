/**
 * The chat's front layer on Claude Haiku 5.5 (D-20261207-chat-front-layer-haiku, kun#298).
 *
 * One call places a first message (decide), splits it into steps (split), rewrites it (brief), names its intent lane (intent), talks it over (talk) or classifies a user report (report). The prompts, schemas and
 * checks are the ones in .claude/scripts/lib/local.mjs: they are what the bench scored, so they are imported, never copied.
 * The client sends words and a choice of job; the department list, the prompts, the schema and the model live here.
 *
 * Money: integer micro-dollars (one token at $X per million costs X micro-dollars). The team's month and each login's day are
 * kept in the database (FrontSpend), because production runs in many isolates and module memory cannot hold a cap.
 * Message text and replies are never logged or stored: only the login, the job, counts, cost and the reason.
 *
 * Everything outside this file is injected (client, store, env, clock) so the tests run with no key and no database.
 */
import Anthropic from "@anthropic-ai/sdk";
import {
  briefRequest,
  checkBrief,
  checkDecision,
  checkIntent,
  checkReport,
  checkSplit,
  checkTalk,
  decideMessages,
  decideSchema,
  intentRequest,
  reportRequest,
  splitRequest,
  talkRequest,
} from "../../../.claude/scripts/lib/local.mjs";
import intents from "../../../departments/_shared/intents.json";
import business from "../../../departments/business/pack.json";
import image from "../../../departments/image/pack.json";
import marketing from "../../../departments/marketing/pack.json";
import rnd from "../../../departments/rnd/pack.json";
import sales from "../../../departments/sales/pack.json";
import support from "../../../departments/support/pack.json";
import tech from "../../../departments/tech/pack.json";
import video from "../../../departments/video/pack.json";
import {
  FRONT_SPLIT_TEXT_MAX,
  type FrontBrief,
  type FrontDecision,
  type FrontOp,
  type FrontReason,
  type FrontReport,
  type FrontRequest,
  type FrontResponse,
  type FrontStep,
  type FrontTalk,
} from "./contract";
import { findSecrets, redact } from "./redact";

export const FRONT_MODEL = "claude-haiku-5-5";
export const FRONT_MAX_TOKENS = 2048;
export const FRONT_TIMEOUT_MS = 20_000;
/** The most a login may ask for in one UTC day. */
export const FRONT_DAILY_CALLS = 200;
/** The most the cap may ever be: the Console workspace's $10 limit stays the backstop. */
export const FRONT_CAP_MAX_USD = 9.5;

// Per million tokens, USD — which is also micro-dollars per token. Haiku 5.5, 5-minute cache write.
const PRICE = { input: 0.1, write: 0.125, read: 0.01, output: 0.5 } as const;

// ---- the department list --------------------------------------------------------------------------------------------
// The bench (local-bench.mjs) reads departments/<name>/pack.json in THIS order and passes name, description and the English
// keywords. A Worker has no filesystem, so the same files are imported; the order is part of the prompt that was scored.
type Pack = { description: string; keywords?: { en?: string[] } };
const PACKS: Record<string, Pack> = { tech, sales, support, business, marketing, video, image, rnd };
export const FRONT_DEPT_ORDER = ["tech", "sales", "support", "business", "marketing", "video", "image", "rnd"] as const;
export const FRONT_DEPTS = FRONT_DEPT_ORDER.map((name) => ({
  name,
  description: PACKS[name].description,
  keywords: PACKS[name].keywords?.en,
}));

/** The intent lanes (machine#229) as the prompt names them: kun's table, imported for the same reason as the packs. */
export const FRONT_LANES = intents.lanes.map((l) => ({ id: l.id, en: l.name.en, ar: l.name.ar }));

// ---- the lane switch and the cap ------------------------------------------------------------------------------------
export type Env = Record<string, string | undefined>;

/** The key of this lane and no other: never ANTHROPIC_API_KEY, which would switch on every uncapped caller. */
export const frontKey = (env: Env): string => env.FRONT_ANTHROPIC_API_KEY?.trim() ?? "";
export const frontEnabled = (env: Env): boolean => env.FRONT_HAIKU_ENABLED === "1" && frontKey(env) !== "";

/** The team's month, in micro-dollars: FRONT_CAP_USD (default 9.5), never above 9.5. */
export function capMicro(env: Env): number {
  const raw = env.FRONT_CAP_USD?.trim();
  const n = raw ? Number(raw) : FRONT_CAP_MAX_USD;
  const usd = Number.isFinite(n) ? n : FRONT_CAP_MAX_USD;
  return Math.max(0, Math.floor(Math.min(usd, FRONT_CAP_MAX_USD) * 1e6));
}

export interface Usage {
  input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  output_tokens?: number | null;
}

/** What one reply cost, rounded up to a micro-dollar. Thinking tokens, if any, are in output_tokens. */
export function costMicro(u: Usage): number {
  return Math.ceil(
    (u.input_tokens ?? 0) * PRICE.input +
      (u.cache_creation_input_tokens ?? 0) * PRICE.write +
      (u.cache_read_input_tokens ?? 0) * PRICE.read +
      (u.output_tokens ?? 0) * PRICE.output,
  );
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/**
 * A worst case, held before the call. A token is never shorter than a byte of UTF-8 here, so the request's bytes bound its input
 * tokens (priced at the dearest input rate), plus a margin for the format prompt the API adds, plus max_tokens at the output price.
 * A heuristic ceiling, not a measurement: the real cost replaces it after the call.
 */
export function estimateMicro(requestBytes: number): number {
  return Math.ceil((requestBytes + 500) * PRICE.write + FRONT_MAX_TOKENS * PRICE.output);
}

// ---- schemas --------------------------------------------------------------------------------------------------------
type Schema = { type?: string; enum?: unknown[]; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: boolean; items?: Schema; minLength?: number; maxLength?: number; minimum?: number; maximum?: number; minItems?: number; maxItems?: number };

/** Keywords structured outputs reject (docs: string and number constraints, array sizes). Our own check enforces them. */
const UNSUPPORTED = ["minLength", "maxLength", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minItems", "maxItems", "pattern", "format"];

/** The schema as the API accepts it: constraints removed, an integer range spelled out, a bare enum given its type. */
export function apiSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(apiSchema);
  if (!s || typeof s !== "object") return s;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
    if (UNSUPPORTED.includes(k)) continue;
    out[k] = k === "properties" && v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([n, p]) => [n, apiSchema(p)])) : apiSchema(v);
  }
  // A small integer range becomes the list of its values. Without it the model numbered split steps from 0 (6 of 10 splits refused).
  const { type, minimum, maximum } = s as Schema;
  if (type === "integer" && minimum !== undefined && maximum !== undefined) out.enum = Array.from({ length: maximum - minimum + 1 }, (_, i) => minimum + i);
  if (Array.isArray(out.enum) && out.type === undefined && out.enum.every((e) => typeof e === "string")) out.type = "string";
  return out;
}

/** The length limits were written to stop a small local model from rambling. Haiku runs a little over them, and a good reply is not refused for that. */
const LENGTH_SLACK = 2;

/** Does the reply fit the ORIGINAL schema, constraints included? (The API cannot enforce lengths and ranges for us.) */
export function fits(s: Schema, v: unknown): boolean {
  if (s.enum) return s.enum.includes(v);
  switch (s.type) {
    case "object": {
      if (!v || typeof v !== "object" || Array.isArray(v)) return false;
      const o = v as Record<string, unknown>;
      const props = s.properties ?? {};
      if ((s.required ?? []).some((k) => !(k in o))) return false;
      if (s.additionalProperties === false && Object.keys(o).some((k) => !(k in props))) return false;
      return Object.entries(props).every(([k, p]) => !(k in o) || fits(p, o[k]));
    }
    case "array": {
      if (!Array.isArray(v)) return false;
      if (s.minItems !== undefined && v.length < s.minItems) return false;
      if (s.maxItems !== undefined && v.length > s.maxItems) return false;
      return !s.items || v.every((x) => fits(s.items as Schema, x));
    }
    case "string": {
      if (typeof v !== "string") return false;
      const n = [...v].length;
      return (s.minLength === undefined || n >= s.minLength) && (s.maxLength === undefined || n <= s.maxLength * LENGTH_SLACK);
    }
    case "integer":
      return typeof v === "number" && Number.isInteger(v) && (s.minimum === undefined || v >= s.minimum) && (s.maximum === undefined || v <= s.maximum);
    default:
      return false;
  }
}

// ---- the jobs -------------------------------------------------------------------------------------------------
type Message = { role: string; content: string };
interface Job {
  messages: Message[];
  schema: Schema;
  /** The reply's object -> the result to send, or null when it is not one we may act on. */
  accept: (value: unknown) => Record<string, unknown> | null;
}

/** `talk` only: what was said before the text, and how many questions the door has asked. */
export interface Talked {
  turns: { who: "person" | "kun"; text: string }[];
  asked: number;
}

export function buildJob(op: FrontOp, text: string, dept: string | null, repo: string, talked: Talked = { turns: [], asked: 0 }): Job {
  // local.mjs defaults `dept = null`, which TypeScript reads as the type `null`: the value is a department name or null.
  const known = dept as null;
  if (op === "decide") {
    const input = { text, depts: FRONT_DEPTS, dept: known };
    return {
      messages: decideMessages(input),
      schema: decideSchema(input) as Schema,
      accept: (v) => {
        const decision = checkDecision(v, input) as FrontDecision | null;
        return decision ? { decision, why: String((v as { why?: unknown }).why ?? "") } : null;
      },
    };
  }
  if (op === "talk") {
    const input = { turns: [...talked.turns, { who: "person", text }], depts: FRONT_DEPTS, asked: talked.asked };
    const { messages, schema } = talkRequest(input);
    return {
      messages,
      schema: schema as Schema,
      accept: (v) => {
        const talk = checkTalk(v, input) as FrontTalk | null;
        return talk ? { talk } : null;
      },
    };
  }
  if (op === "report") {
    const { messages, schema } = reportRequest({ text });
    return {
      messages,
      schema: schema as Schema,
      accept: (v) => {
        const r = checkReport(v) as { ok: boolean; report?: FrontReport };
        return r.ok ? { report: r.report } : null;
      },
    };
  }
  if (op === "intent") {
    const { messages, schema } = intentRequest({ text, lanes: FRONT_LANES });
    return {
      messages,
      schema,
      accept: (v) => {
        const intent = checkIntent(v, { lanes: FRONT_LANES });
        return intent ? { intent } : null;
      },
    };
  }
  if (op === "split") {
    const { messages, schema } = splitRequest({ ask: text, depts: FRONT_DEPTS });
    return { messages, schema, accept: (v) => ({ steps: checkSplit(v, { repo }) as FrontStep[] }) };
  }
  const { messages, schema } = briefRequest({ text, dept: known });
  return {
    messages,
    schema,
    accept: (v) => {
      const r = checkBrief(v, text) as { ok: boolean; brief?: FrontBrief };
      return r.ok ? { brief: r.brief } : null;
    },
  };
}

/** The exact body of the API call. Named fields only: nothing from the client's body is spread into it. */
export function buildParams(job: Job): Record<string, unknown> {
  const [system, ...rest] = job.messages;
  return {
    model: FRONT_MODEL,
    max_tokens: FRONT_MAX_TOKENS,
    system: system.content,
    messages: rest.map((m) => ({ role: m.role, content: m.content })),
    // No temperature, top_p, top_k or prefill: Haiku 5.5 answers those with a 400. Thinking is left unset.
    output_config: { effort: "low", format: { type: "json_schema", schema: apiSchema(job.schema) } },
  };
}

// ---- the world, injected --------------------------------------------------------------------------------------------
export interface Reply {
  content: { type: string; text?: string }[];
  stop_reason: string | null;
  usage?: Usage | null;
}
export type Create = (params: Record<string, unknown>, opts: { timeout: number }) => Promise<Reply>;

/** The spend record. Each method may throw: the caller then makes no call. */
export interface FrontStore {
  /** Count one call for this login-day if it is under `limit`. */
  reserveDay(key: string, limit: number): Promise<boolean>;
  /** Give a day's call back (the month refused, or the API never ran). */
  releaseDay(key: string): Promise<void>;
  /** Hold `estimate` against the month in one conditional statement: true only if the month is open and total + estimate <= cap. */
  reserveMonth(key: string, estimate: number, cap: number): Promise<boolean>;
  /** Add `delta` (real cost minus the estimate; negative to give back) to the month. */
  adjustMonth(key: string, delta: number): Promise<void>;
  /** Stop the lane for the rest of the month, for every isolate. */
  closeMonth(key: string): Promise<void>;
}

export interface FrontDeps {
  env: Env;
  create: () => Create | null;
  store: FrontStore;
  now: () => Date;
  /** The text with secrets redacted, or null when something still looks like one. */
  scrub?: (text: string) => string | null;
  log?: (line: Record<string, unknown>) => void;
}

export const defaultScrub = (text: string): string | null => {
  const r = redact(text);
  return findSecrets(r.text).length ? null : r.text;
};

const BILLING = /credit balance|billing|spend limit|usage limit/i;

type Failure = { reason: FrontReason; status?: number; /** the API ran and answered: nothing was billed */ released: boolean };

/** Say what went wrong without keeping the error's message, which can echo the request. */
export function classify(error: unknown): Failure {
  if (error instanceof Anthropic.APIConnectionTimeoutError || error instanceof Anthropic.APIUserAbortError) return { reason: "timeout", released: false };
  if (error instanceof Anthropic.APIError && typeof error.status === "number") {
    const billing = error.status === 402 || BILLING.test(error.message);
    return { reason: billing ? "billing" : "model_error", status: error.status, released: true };
  }
  return { reason: "model_error", released: false }; // dropped connection, or something unknown: usage unknown, the estimate stays
}

const fail = (reason: FrontReason): FrontResponse => ({ ok: false, reason });

/** One first message through the front layer. Never throws; every expected failure is `{ ok: false, reason }`. */
export async function runFront(deps: FrontDeps, login: string, input: FrontRequest): Promise<FrontResponse> {
  const started = Date.now();
  const log = deps.log ?? ((l) => console.info("[front]", JSON.stringify(l)));
  const note = (reason: string, extra: Record<string, unknown> = {}) => log({ login, op: input.op, reason, ms: Date.now() - started, ...extra });
  const stop = (reason: FrontReason, extra?: Record<string, unknown>) => (note(reason, extra), fail(reason));

  if (!frontEnabled(deps.env)) return fail("off");
  if (input.op === "split" && input.text.length > FRONT_SPLIT_TEXT_MAX) return stop("too_long");
  const scrub = deps.scrub ?? defaultScrub;
  const text = scrub(input.text);
  if (text === null) return stop("secret");
  // The earlier turns go to the model too, so they pass the same check.
  const turns: Talked["turns"] = [];
  for (const t of (input.op === "talk" && input.turns) || []) {
    const clean = scrub(t.text);
    if (clean === null) return stop("secret");
    turns.push({ who: t.who, text: clean });
  }
  const create = deps.create();
  if (!create) return fail("off");

  const job = buildJob(input.op, text, input.dept ?? null, input.repo ?? "kun", { turns, asked: input.asked ?? 0 });
  const params = buildParams(job);
  const estimate = estimateMicro(bytes(JSON.stringify(params)));
  const now = deps.now().toISOString();
  const monthKey = `month:${now.slice(0, 7)}`;
  const dayKey = `day:${now.slice(0, 10)}:${login}`;
  const cap = capMicro(deps.env);

  // The day first (it is the cheaper refusal), then the month; a refused month gives the day's call back.
  try {
    if (!(await deps.store.reserveDay(dayKey, FRONT_DAILY_CALLS))) return stop("daily");
  } catch {
    return stop("ledger");
  }
  const giveBackDay = () => deps.store.releaseDay(dayKey).catch(() => undefined);
  try {
    if (!(await deps.store.reserveMonth(monthKey, estimate, cap))) {
      await giveBackDay();
      return stop("capped");
    }
  } catch {
    await giveBackDay();
    return stop("ledger");
  }
  const settle = (actual: number) => deps.store.adjustMonth(monthKey, actual - estimate).catch(() => undefined);

  let reply: Reply;
  try {
    reply = await create(params, { timeout: FRONT_TIMEOUT_MS });
  } catch (error) {
    const f = classify(error);
    if (f.released) {
      await settle(0);
      await giveBackDay();
    }
    if (f.reason === "billing") await deps.store.closeMonth(monthKey).catch(() => undefined);
    return stop(f.reason, { status: f.status, estimate });
  }

  // The reply is in and billed, whatever it says.
  const cost = reply.usage ? costMicro(reply.usage) : estimate;
  if (reply.usage) await settle(cost);
  const counts = { cost, estimate, inTokens: reply.usage?.input_tokens ?? null, outTokens: reply.usage?.output_tokens ?? null };

  if (reply.stop_reason === "refusal" || reply.stop_reason === "max_tokens") return stop("bad_reply", { ...counts, stop: reply.stop_reason });
  // The first block can be thinking: read text blocks by type.
  const raw = (reply.content ?? []).filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join("");
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return stop("bad_reply", counts);
  }
  if (!fits(job.schema, value)) return stop("bad_reply", counts);
  const result = job.accept(value);
  if (!result) return stop("bad_reply", counts);

  const ms = Date.now() - started;
  note("ok", counts);
  return { ok: true, op: input.op, ...result, ms } as FrontResponse;
}

/** The real client: its own key, never the plain one; no retries (the app's fallback is the retry). */
let client: Anthropic | null = null;
export function realCreate(env: Env): Create | null {
  const apiKey = frontKey(env);
  if (!apiKey) return null;
  client ??= new Anthropic({ apiKey, authToken: null, baseURL: "https://api.anthropic.com", maxRetries: 0, timeout: FRONT_TIMEOUT_MS });
  const c = client;
  // output_config is not in SDK 0.68's types yet; the API reads it.
  return (params, opts) => c.messages.create(params as unknown as Anthropic.MessageCreateParamsNonStreaming, opts) as unknown as Promise<Reply>;
}
