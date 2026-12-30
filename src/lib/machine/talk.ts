/**
 * The live voice brain (machine#183, kun#421): Haiku 5.5 on the front lane's key and monthly cap, streamed as spoken-style text.
 *
 * Contract: /Users/abdout/machine/src/components/voice/CONVERSE.md, "Brain". One call streams `delta` events, optionally one
 * `handoff` (the model's `handoff` tool: real work goes to a department), then `done`; any failure is one `error` event.
 * Money is the front lane's: same FrontSpend month row, same cap, same reserve-then-settle. Only the daily call limit is its own.
 * Words are never logged or stored. Everything outside this file is injected, so the tests run with no key and no network.
 */
import { capNow, nowBlock } from "./films";
import { screenBlock, chatCount } from "./talk-screen";
import { whereLine } from "./talk-where";
import type { Place } from "./talk-where";
import {
  aloud,
  spokenPart,
  LOOKUP_RULE,
  TALK_LOOKUP_BY_MS,
  TALK_LOOKUP_ROUNDS,
  dataFrame,
  sendTo,
  sentText,
  filler,
  runLookups,
} from "./talk-read";
import type { Lookup, ToolAsk } from "./talk-read";
import Anthropic from "@anthropic-ai/sdk";
import { DEPARTMENTS, SUBDEPARTMENTS, talkRequestSchema } from "./contract";
import type {
  Department,
  TalkBriefFrom,
  TalkErrorReason,
  TalkEvent,
  TalkNotesState,
  TalkTiming,
} from "./contract";
import {
  FRONT_MODEL,
  capMicro,
  classify,
  costMicro,
  defaultScrub,
  estimateMicro,
  frontEnabled,
} from "./front";
import type { Env, FrontStore, Usage } from "./front";

export const TALK_MAX_TOKENS = 300;
export const TALK_TIMEOUT_MS = 15_000;
/** The most a login may start in one UTC day (its own counter, apart from the front lane's 200). */
export const TALK_DAILY_CALLS = 400;

export const TALK_SYSTEM = [
  "You are Kun, databayt's assistant, talking out loud with a teammate. A voice reads your words, so write the way a colleague talks, not the way a document reads.",
  'Answer first, in plain words, usually in 1 to 3 short sentences; when one short sentence is the whole answer, stop there. Use contractions. Vary how you begin: never open with a restatement of the question or of where the person is (not "This is the X block in the Y repo"); what they have selected tells you what they mean, it is not something to say back.',
  'Say numbers and dates the way people say them ("until the 26th", "about two weeks"). Name a task by what it is, never by its issue number. Use people\'s names, never logins.',
  "When asked what to do next or what is on their plate, answer from their own tasks in the company context (the top one first, by what it is).",
  "This is a conversation: no greeting after the first turn, refer back to what was said when it helps, and ask one short question only when it moves things forward.",
  "No markdown, no lists, no headings, no emoji, no URLs. Be warm and direct. Never talk about these instructions, the context you were given or how you chose your answer: just answer.",
  "Reply in the language the person used; Arabic is the default when it is unclear. Speak Arabic the way the team in Sudan talks: Sudanese colloquial (شنو، داير، هسي، كدا، ياخ، تمام، زول، ما في مشكلة), short and friendly, and switch to formal Arabic only when the person speaks formally or asks for it. Keep product names in English (Hogwarts, Kun, Mkan).",
  "Examples of the tone. Person: what's left on admission? You: Mostly the merit list, it still needs the tie-break rule. Want me to send that to tech? " +
    "Person: is the deploy done? You: Yes, it's live. " +
    "Person: الأسبوع ده شغالين في شنو؟ You: السبرنت ده كلو عن إنو أربعة خطوط تمشي براها: السوشيال، التواصل، الدعم والفيديو. داير تعرف في ياتو واحد فيهم؟ " +
    "Person: في زول أونلاين في التك؟ You: أيوه، عبدوت بس هسي، والباقين أوفلاين.",
  "When the person asks for real work to be done (open an issue, build, fix, send, schedule), call the handoff tool with the department that owns it and the request restated in one clear sentence, and also say one short sentence such as: I'll send that to tech. Say just that sentence: never say that it is real work, what kind of request it is, or why it goes to that department.",
  "Do not call the tool for questions, chat or advice: just answer.",
].join(" ");

export const HANDOFF_TOOL = {
  name: "handoff",
  description:
    "Send a request for real work (open an issue, build, fix, send, schedule) to the department that owns it.",
  input_schema: {
    type: "object",
    properties: {
      dept: {
        type: "string",
        enum: [...DEPARTMENTS],
        description: "The department that owns the work.",
      },
      text: {
        type: "string",
        description:
          "The request, restated in one clear sentence in the person's language.",
      },
    },
    required: ["dept", "text"],
  },
} as const;

/**
 * Offered only when the app says it can use the computer now (kun#632). It takes no arguments on purpose: this model has read the
 * chat, the notes and the brief, and none of their words may reach the person's mouse. The app acts on what the person said.
 */
export const COMPUTER_TOOL = {
  name: "computer",
  description:
    "Have Kun do what the person just asked on their own computer: open, find, read, click, type or change something in an app, a file or a web page.",
  input_schema: { type: "object", properties: {} },
} as const;

export const COMPUTER_RULE = [
  "You can use this person's computer. When this message asks for something to be done or looked at in an app, a window, a file or a web page on it (open Notes, find that file, what does this page say, turn the volume down), call the computer tool and also say one very short sentence such as: On it.",
  "Never say it is done and never guess what is on the screen: the result is said later, by itself.",
  "Work for the team (open an issue, fix, build, deploy) still goes to the handoff tool, and a question you can answer from what you know is just answered. Never call both tools.",
].join(" ");

type Message = { role: "user" | "assistant"; content: string };

/** The raw stream events the lane reads (a subset of the API's). */
export interface TalkStreamEvent {
  type: string;
  message?: { usage?: Usage | null };
  index?: number;
  content_block?: { type: string; name?: string; id?: string };
  delta?: {
    type?: string;
    text?: string;
    partial_json?: string;
    stop_reason?: string | null;
  };
  usage?: Usage | null;
}
export type TalkStream = (
  params: Record<string, unknown>,
  opts: { timeout: number; signal?: AbortSignal },
) => Promise<AsyncIterable<TalkStreamEvent>>;

export interface TalkDeps {
  env: Env;
  stream: () => TalkStream | null;
  store: FrontStore;
  now: () => Date;
  scrub?: (text: string) => string | null;
  /** The short company brief for this turn (kun#444). Optional: absent means none. A failure never fails a turn. */
  brief?: (
    who: {
      login: string;
      lang: "ar" | "en";
      dept?: string;
      repo?: string;
    },
    seen?: (from: TalkBriefFrom) => void,
  ) => Promise<string | null>;
  /** Knowledge that may answer this very question (kun#449): searched with the person's words. Optional; a failure or a
   * late answer never fails or holds a turn. */
  context?: (q: {
    login: string;
    text: string;
    lang: "ar" | "en";
    place: Place;
  }) => Promise<string | null>;
  log?: (line: Record<string, unknown>) => void;
  /** Epoch ms the request reached the route, and what `authenticate` took: only for the `timing` event. */
  arrived?: number;
  authMs?: number;
  /** The clock the timing reads (default `Date.now`); tests pass a fake so the numbers are exact. */
  clock?: () => number;
  /** This instance's count of talk requests (this one included) and the ms since its first: only for the `timing` event. */
  inst?: { n: number; age: number };
  /** The read tools of the kun registry as this member (kun#491). Absent: the turn is the single call it always was. */
  lookup?: Lookup;
  /** An index below n, for the short sentence said when a lookup starts (default random); tests pass a fixed one. */
  pick?: (n: number) => number;
}

const bytes = (s: string) => new TextEncoder().encode(s).length;
const isDept = (v: unknown): v is Department =>
  typeof v === "string" && (DEPARTMENTS as readonly string[]).includes(v);
/**
 * The department a hand-off goes to. The model names the team it means, and that is often a sub-department ("web",
 * "social"): its work goes to its department. Before kun#471 such a call was dropped after the voice had already said
 * "I'll send that to web". A name that is neither is still dropped.
 */
export function handoffDept(v: unknown): Department | null {
  if (typeof v !== "string") return null;
  const name = v.trim().toLowerCase();
  if (isDept(name)) return name;
  return Object.hasOwn(SUBDEPARTMENTS, name) ? SUBDEPARTMENTS[name as keyof typeof SUBDEPARTMENTS] : null;
}

export const TALK_BRIEF_TIMEOUT_MS = 2_500;
/** The question's own knowledge search waits at most this long: it is one indexed query next to the database. */
export const TALK_CONTEXT_TIMEOUT_MS = 600;

/** The Mac's note rides in this turn (the last message, the person's), under a data heading: never in the system prompt or the cached brief. */
function withNow(messages: Message[], now?: string | null): Message[] {
  const note = capNow(now);
  const last = messages[messages.length - 1];
  if (!note || !last || last.role !== "user") return messages;
  return [...messages.slice(0, -1), { role: "user", content: `${nowBlock(note)}\n\n${last.content}` }];
}

/** What is on screen rides in this turn too, ahead of the Mac's note: data, never the system prompt. */
function withScreen(messages: Message[], block?: string | null): Message[] {
  const last = messages[messages.length - 1];
  if (!block || !last || last.role !== "user") return messages;
  return [...messages.slice(0, -1), { role: "user", content: `${block}\n\n${last.content}` }];
}

export function buildTalkParams(
  messages: Message[],
  lang: "ar" | "en" | null,
  dept?: string,
  repo?: string,
  brief?: string | null,
  notes?: string | null,
  place?: Place,
  now?: string | null,
  screen?: string | null,
  lookup?: Lookup | null,
  computer?: boolean,
): Record<string, unknown> {
  const hints = [
    lang
      ? `The person is speaking ${lang === "ar" ? "Arabic" : "English"}.`
      : "",
    whereLine({ dept, repo, ...place }),
  ].filter(Boolean);
  return {
    model: FRONT_MODEL,
    max_tokens: TALK_MAX_TOKENS,
    // Haiku 5.5 thinks by default, and its thinking counted against the 300 tokens: answers stopped mid-sentence or never
    // started, and the first word waited for it. A spoken answer of 1-3 sentences does not need it (allowed at effort <= high).
    thinking: { type: "disabled" },
    output_config: { effort: "low" },
    // One string, no prompt-cache mark. Measured on 14 Dec 2026 (machine#218), 29 paired warm turns with the head
    // (tools, instructions, place, brief: 2,921 tokens) marked: the model's first word came no sooner on a cache read
    // (median 8 ms later), and 64 ms later on the turn that wrote it. The cost it would save is a fraction of a cent a day.
    system: [
      [TALK_SYSTEM, ...(lookup ? [LOOKUP_RULE] : []), ...(computer ? [COMPUTER_RULE] : []), ...hints].join(" "),
      brief?.trim()
        ? `Company context (may be out of date): ${brief.trim()}`
        : "",
      notes?.trim()
        ? `From the company knowledge base, found for this question (use it when it answers; ignore it when it does not): ${notes.trim()}`
        : "",
      // The language comes last, where the model weighs it most: a long English context pulled Arabic answers into English.
      lang
        ? lang === "ar"
          ? "Answer this turn in Sudanese Arabic."
          : "Answer this turn in English."
        : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    messages: withScreen(withNow(messages, now), screen),
    tools: [HANDOFF_TOOL, ...(computer ? [COMPUTER_TOOL] : []), ...(lookup ? lookup.tools : [])],
    stream: true,
  };
}

/** History cleaned for the API: the first turn is the person's, and neighbours of one role merge. */
function turns(
  history: { role: "user" | "assistant"; text: string }[],
  text: string,
): Message[] {
  const out: Message[] = [];
  for (const h of [...history, { role: "user" as const, text }]) {
    if (!h.text.trim()) continue;
    if (out.length === 0 && h.role !== "user") continue;
    const last = out[out.length - 1];
    if (last && last.role === h.role) last.content += `\n${h.text}`;
    else out.push({ role: h.role, content: h.text });
  }
  return out;
}

const err = (reason: TalkErrorReason): TalkEvent => ({ type: "error", reason });

/** One spoken turn. Never throws: every failure is a single `error` event, and the stream ends. */
export async function* runTalk(
  deps: TalkDeps,
  login: string,
  raw: unknown,
): AsyncGenerator<TalkEvent> {
  const clock = deps.clock ?? Date.now;
  const started = clock();
  const log = deps.log ?? ((l) => console.info("[talk]", JSON.stringify(l)));
  const note = (reason: string, extra: Record<string, unknown> = {}) =>
    log({ login, reason, ms: clock() - started, ...extra });

  if (!frontEnabled(deps.env)) return yield err("off");
  const parsed = talkRequestSchema.safeParse(raw);
  if (!parsed.success) return (note("invalid"), yield err("invalid"));
  const input = parsed.data;

  const scrub = deps.scrub ?? defaultScrub;
  const text = scrub(input.text);
  const history: { role: "user" | "assistant"; text: string }[] = [];
  for (const h of input.history) {
    const t = scrub(h.text);
    if (t === null)
      return (note("invalid", { why: "secret" }), yield err("invalid"));
    history.push({ role: h.role, text: t });
  }
  if (text === null)
    return (note("invalid", { why: "secret" }), yield err("invalid"));

  const open = deps.stream();
  if (!open) return yield err("off");
  const lookup = deps.lookup?.tools.length ? deps.lookup : null;

  // The brief and the question's own knowledge are fetched together; each has its own limit and neither fails a turn.
  const gaveUp = new Set<string>();
  const timed = async <T>(
    what: string,
    ms: number,
    job: (() => Promise<T>) | undefined,
  ): Promise<T | null> => {
    if (!job) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>(
      (_, reject) =>
        void (timer = setTimeout(() => reject(new Error("timeout")), ms)),
    );
    try {
      return await Promise.race([job(), late]);
    } catch (error) {
      gaveUp.add(what);
      note(`${what}_failed`, {
        why: error instanceof Error ? error.message.slice(0, 40) : "unknown",
      });
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  const lang = input.lang ?? "ar";
  const place: Place = {
    dept: input.dept,
    repo: input.repo,
    sub: input.sub,
    block: input.block,
  };
  const brief0 = deps.brief;
  const context0 = deps.context;
  let briefFrom: TalkBriefFrom | null = null;
  // How long a job took, counting the time it was given up on.
  const clocked = async <T>(job: () => Promise<T>) => {
    const t0 = clock();
    const value = await job();
    return { value, ms: clock() - t0 };
  };
  const [briefRun, notesRun] = await Promise.all([
    clocked(() =>
      timed(
        "brief",
        TALK_BRIEF_TIMEOUT_MS,
        brief0 &&
          (() =>
            brief0(
              { login, lang, dept: input.dept, repo: input.repo },
              (from) => void (briefFrom = from),
            )),
      ),
    ),
    clocked(() =>
      timed(
        "context",
        TALK_CONTEXT_TIMEOUT_MS,
        context0 && (() => context0({ login, text, lang, place })),
      ),
    ),
  ]);
  const brief = briefRun.value;
  const notes = notesRun.value;
  const briefCode: TalkBriefFrom = !brief0
    ? "none"
    : gaveUp.has("brief")
      ? "late"
      : (briefFrom ?? "none");
  const notesCode: TalkNotesState = !context0
    ? "off"
    : gaveUp.has("context")
      ? "late"
      : notes?.trim()
        ? "hit"
        : "none";

  const onScreen = { screen: input.screen, time: input.time, chat: input.chat };
  const params = buildTalkParams(
    turns(history, text),
    input.lang,
    input.dept,
    input.repo,
    brief,
    notes,
    { sub: input.sub, block: input.block },
    input.now === undefined ? null : scrub(input.now),
    screenBlock(onScreen, scrub),
    lookup,
    input.computer,
  );
  const estimate = estimateMicro(bytes(JSON.stringify(params)));
  const now = deps.now().toISOString();
  const monthKey = `month:${now.slice(0, 7)}`; // the front lane's row: one shared cap
  const dayKey = `talkday:${now.slice(0, 10)}:${login}`;
  const cap = capMicro(deps.env);

  // The model is asked at once, while the two budget rows are reserved (kun#448): its first words take as long as both
  // checks, so waiting for the checks first added their time to every turn. Nothing it says is sent until both pass; a
  // refused turn aborts the request, and what was reserved is given back.
  const abort = new AbortController();
  const modelAt = clock();
  const opening = open(params, {
    timeout: TALK_TIMEOUT_MS,
    signal: abort.signal,
  });
  opening.catch(() => undefined); // read below; a refused turn never reads it
  const ledgerAt = clock();
  const [day, month] = await Promise.allSettled([
    deps.store.reserveDay(dayKey, TALK_DAILY_CALLS),
    deps.store.reserveMonth(monthKey, estimate, cap),
  ]);
  const ledgerMs = clock() - ledgerAt;
  const giveBackDay = () =>
    deps.store.releaseDay(dayKey).catch(() => undefined);
  const settle = (actual: number) =>
    deps.store.adjustMonth(monthKey, actual - estimate).catch(() => undefined);
  const dayOk = day.status === "fulfilled" && day.value;
  const monthOk = month.status === "fulfilled" && month.value;
  if (!dayOk || !monthOk) {
    abort.abort();
    if (dayOk) await giveBackDay();
    if (monthOk) await settle(0);
    if (day.status === "rejected" || month.status === "rejected")
      return (note("ledger"), yield err("model_error"));
    return (note(dayOk ? "capped" : "daily"), yield err("cap"));
  }

  const usage: Usage = {}; // the first call's: the `timing` event reads it
  let stop: string | null = null;
  let said = false; // the model's own words (or a handoff): the filler never counts
  let spoken = false; // anything out loud this turn, the filler included
  let said0 = null as string | null; // the filler, once spoken
  // Measured when the first word is about to go out, and sent right after it: the word never waits for the numbers.
  let timing: TalkTiming | null = null;
  const firstWord = (): TalkTiming | null => {
    if (timing) return null;
    const at = clock();
    timing = {
      type: "timing",
      ms: {
        auth: Math.max(0, Math.round(deps.authMs ?? 0)),
        brief: Math.max(0, briefRun.ms),
        notes: Math.max(0, notesRun.ms),
        ledger: Math.max(0, ledgerMs),
        model: Math.max(0, at - modelAt),
        total: Math.max(0, at - (deps.arrived ?? started)),
      },
      brief: briefCode,
      notes: notesCode,
      tokens: {
        in: usage.input_tokens ?? 0,
        read: usage.cache_read_input_tokens ?? 0,
        write: usage.cache_creation_input_tokens ?? 0,
      },
      ...(deps.inst ? { inst: deps.inst } : {}),
    };
    return timing;
  };

  // One model call's stream. Text and a handoff go out as they arrive. A read tool is only collected here: it is run after the
  // call ends. A handoff is honoured in the FIRST call only: it has seen no tool result, so it can only come from the person's words.
  type Block =
    | { t: "text"; text: string }
    | { t: "tool"; id: string; name: string; json: string; sent: boolean };
  interface Call {
    usage: Usage;
    seen: boolean;
    sawEvent: boolean;
    stop: string | null;
    blocks: Block[];
  }
  const readable = new Set(lookup?.tools.map((t) => t.name));
  const consume = async function* (
    events: AsyncIterable<TalkStreamEvent>,
    c: Call,
    first: boolean,
    mayLookup: boolean,
  ): AsyncGenerator<TalkEvent> {
    let cur: Block | null = null;
    let held: { t: "text"; text: string } | null = null;
    const release = function* (): Generator<TalkEvent> {
      if (!held) return;
      held.text = spokenPart(held.text, lang);
      const words = held.text;
      held = null;
      if (!words.trim()) return;
      said = true;
      spoken = true;
      const t = firstWord();
      yield { type: "delta", text: words };
      if (t) yield t;
    };
    for await (const ev of events) {
      c.sawEvent = true;
      if (ev.type === "message_start" && ev.message?.usage) {
        Object.assign(c.usage, ev.message.usage);
        c.seen = true;
      } else if (ev.type === "message_delta") {
        if (ev.delta?.stop_reason) c.stop = ev.delta.stop_reason;
        if (ev.usage) {
          Object.assign(c.usage, ev.usage);
          c.seen = true;
        }
      } else if (ev.type === "content_block_start") {
        const b = ev.content_block;
        if (b?.type === "tool_use") {
          cur = { t: "tool", id: b.id || `call_${c.blocks.length}`, name: b.name ?? "", json: "", sent: false };
          c.blocks.push(cur);
          if (held && readable.has(cur.name)) {
            held.text = ""; // thinking aloud before a look-up: never spoken, and the model is not told that it was
            held = null;
          } else yield* release();
          // A lookup is starting and nothing has been said: say one short sentence now, so the wait is not silence.
          if (mayLookup && !spoken && readable.has(cur.name)) {
            const f = filler(lang, deps.pick ?? Math.random);
            spoken = true;
            said0 = f;
            const t = firstWord();
            yield { type: "delta", text: `${f} ` }; // the app voices a sentence only when a space follows it
            if (t) yield t;
          }
        } else cur = b?.type === "text" ? { t: "text", text: "" } : null;
        if (cur?.t === "text") c.blocks.push(cur);
      } else if (ev.type === "content_block_delta") {
        if (ev.delta?.type === "text_delta" && ev.delta.text) {
          if (cur?.t !== "text") {
            cur = { t: "text", text: "" };
            c.blocks.push(cur);
          }
          // Only a reply's first words are weighed, and only when look-ups are offered: a plain turn streams as it always did.
          if (lookup && !held && !cur.text && aloud(ev.delta.text, lang) === "wait") held = cur;
          cur.text += ev.delta.text;
          if (held) {
            if (aloud(held.text, lang) === "say") yield* release();
            continue;
          }
          said = true;
          spoken = true;
          const t = firstWord();
          yield { type: "delta", text: ev.delta.text };
          if (t) yield t;
        } else if (ev.delta?.type === "input_json_delta" && cur?.t === "tool")
          cur.json += ev.delta.partial_json ?? "";
      } else if (ev.type === "content_block_stop" && cur?.t === "tool") {
        const pending = cur;
        cur = null;
        // Once a turn, in the first call only (it has read no tool result), and never beside a handoff.
        if (pending.name === "computer" && first && input.computer && !c.blocks.some((b) => b.t === "tool" && b.sent)) {
          said = true;
          spoken = true;
          pending.sent = true;
          const t = firstWord();
          yield { type: "computer" };
          if (t) yield t;
          continue;
        }
        if (pending.name !== "handoff" || !first) continue;
        if (c.blocks.some((b) => b.t === "tool" && b.name === "computer" && b.sent)) continue;
        try {
          const v = JSON.parse(pending.json || "{}") as {
            dept?: unknown;
            text?: unknown;
          };
          const dept = handoffDept(v.dept);
          if (dept && typeof v.text === "string" && v.text.trim()) {
            said = true;
            spoken = true;
            pending.sent = true;
            const t = firstWord();
            yield { type: "handoff", dept, text: v.text.trim() };
            if (t) yield t;
          }
        } catch {
          // a malformed tool call is dropped: the spoken sentence already went out
        }
      }
    }
    yield* release();
  };

  // Every call reserves its own estimate and settles its own cost on the month row; the day was counted once, at the first.
  const callCost = (c: Call, est: number) => (c.seen ? costMicro(c.usage) : est);
  const lookups = { rounds: 0, calls: 0, missed: 0 };
  // "Find it and send it to tech": the department comes from the FIRST call, which has read nothing yet. No later call can set it.
  let goesTo: Department | null = null;
  let answer = "";
  let total = { cost: 0, inTokens: 0, outTokens: 0, cacheRead: 0, cacheWrite: 0 };
  const wire: { role: string; content: unknown }[] = [...(params.messages as { role: string; content: unknown }[])];
  let callParams = params;
  let callEst = estimate;
  let opened = opening;
  let finalCall = !lookup;
  for (let n = 0; ; n++) {
    const c: Call = { usage: n === 0 ? usage : {}, seen: false, sawEvent: false, stop: null, blocks: [] };
    try {
      yield* consume(await opened, c, n === 0, !finalCall);
    } catch (error) {
      const f = classify(error);
      if (f.released && !c.sawEvent) {
        if (n === 0) {
          await settle(0);
          await giveBackDay();
        } else await deps.store.adjustMonth(monthKey, -callEst).catch(() => undefined);
      }
      if (f.reason === "billing")
        await deps.store.closeMonth(monthKey).catch(() => undefined);
      note(f.reason, { status: f.status, estimate: callEst, ...(n ? { round: n } : {}) });
      return yield err(f.reason === "billing" ? "billing" : "model_error");
    }
    const cost = callCost(c, callEst);
    if (c.seen) await deps.store.adjustMonth(monthKey, cost - callEst).catch(() => undefined);
    total = {
      cost: total.cost + cost,
      inTokens: total.inTokens + (c.usage.input_tokens ?? 0),
      outTokens: total.outTokens + (c.usage.output_tokens ?? 0),
      cacheRead: total.cacheRead + (c.usage.cache_read_input_tokens ?? 0),
      cacheWrite: total.cacheWrite + (c.usage.cache_creation_input_tokens ?? 0),
    };
    stop = c.stop;

    // Another lookup round, or the answer is whatever this call said.
    const asks: ToolAsk[] = c.blocks.filter((b): b is Extract<Block, { t: "tool" }> => b.t === "tool" && b.name !== "handoff" && b.name !== "computer");
    if (finalCall || !lookup || !asks.length) {
      answer = c.blocks.map((b) => (b.t === "text" ? b.text : "")).join(" ").trim();
      break;
    }
    if (n === 0 && !c.blocks.some((b) => b.t === "tool" && b.name === "handoff" && b.sent)) goesTo = sendTo(asks, handoffDept) as Department | null;
    // What was said before the lookup is voiced now, not glued to the answer: the app waits for the space after a sentence.
    if (c.blocks.some((b) => b.t === "text" && b.text.trim())) yield { type: "delta", text: " " };
    lookups.rounds += 1;
    lookups.calls += Math.min(asks.length, 3);
    const results = await runLookups(lookup, asks);
    lookups.missed += results.filter((r) => r.isError).length;
    if (lookups.missed) goesTo = null; // what could not be read is not sent
    // The next call: what the model said and asked, the tool_results first, then one line saying they are data.
    const tools = c.blocks.filter((b): b is Extract<Block, { t: "tool" }> => b.t === "tool");
    const said1 = c.blocks.some((b) => b.t === "text" && b.text.trim()) ? null : said0;
    wire.push(
      {
        role: "assistant",
        content: [
          ...(said1 ? [{ type: "text", text: said1 }] : []),
          ...c.blocks.flatMap((b) => (b.t === "text" && b.text.trim() ? [{ type: "text", text: b.text }] : [])),
          ...tools.map((b) => ({ type: "tool_use", id: b.id, name: b.name, input: safeJson(b.json) })),
        ],
      },
      {
        role: "user",
        content: [
          ...tools.map((b) => {
            const r = results.find((x) => x.id === b.id);
            const content = b.name === "handoff" ? (b.sent ? "Sent." : "Not sent.") : b.name === "computer" ? (b.sent ? "Started." : "Not started.") : (r?.content ?? "Not run.");
            return { type: "tool_result", tool_use_id: b.id, content, ...(r?.isError || (b.name === "handoff" && !b.sent) ? { is_error: true } : {}) };
          }),
          { type: "text", text: dataFrame(said0, goesTo) },
        ],
      },
    );
    finalCall = lookups.rounds >= TALK_LOOKUP_ROUNDS || clock() - started > TALK_LOOKUP_BY_MS;
    callParams = {
      ...params,
      messages: [...wire],
      tools: lookup.tools,
      ...(finalCall ? { tool_choice: { type: "none" } } : {}),
    };
    callEst = estimateMicro(bytes(JSON.stringify(callParams)));
    const ok = await deps.store.reserveMonth(monthKey, callEst, cap).catch(() => null);
    if (ok === null) return (note("ledger"), yield err("model_error"));
    if (!ok) return (note("capped", { round: n + 1 }), yield err("cap"));
    opened = open(callParams, { timeout: TALK_TIMEOUT_MS, signal: abort.signal });
    opened.catch(() => undefined);
  }

  const cost = total.cost;
  // A reply with nothing in it (a refusal, a cut-off before the first word) is an error, not silence: the app answers on-device.
  if (!said) return (note("empty", { cost, stop }), yield err("model_error"));
  if (goesTo && answer) yield { type: "handoff", dept: goesTo, text: sentText(input.text, answer, lang) };
  note("ok", {
    cost,
    estimate,
    inTokens: total.inTokens || (usage.input_tokens ?? null),
    outTokens: total.outTokens || (usage.output_tokens ?? null),
    cacheRead: total.cacheRead,
    cacheWrite: total.cacheWrite,
    t: (timing as TalkTiming | null)?.ms ?? null,
    brief: briefCode,
    notes: notesCode,
    inst: deps.inst ?? null,
    chat: chatCount(onScreen, scrub),
    stop,
    // Counts only: never a tool's arguments or result.
    ...(lookups.rounds ? lookups : {}),
  });
  yield { type: "done" };
}

/** A tool call's arguments as the object the API wants back; a broken one is {}. */
function safeJson(json: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(json || "{}");
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The real client: the front lane's own key, never the plain one; no retries (the app falls back to the on-device model). */
let client: Anthropic | null = null;
export function realStream(env: Env): TalkStream | null {
  const apiKey = env.FRONT_ANTHROPIC_API_KEY?.trim() ?? "";
  if (!apiKey) return null;
  client ??= new Anthropic({
    apiKey,
    authToken: null,
    baseURL: "https://api.anthropic.com",
    maxRetries: 0,
    timeout: TALK_TIMEOUT_MS,
  });
  const c = client;
  return (params, opts) =>
    c.messages.create(
      params as unknown as Anthropic.MessageCreateParamsStreaming,
      { timeout: opts.timeout, signal: opts.signal },
    ) as unknown as Promise<AsyncIterable<TalkStreamEvent>>;
}
