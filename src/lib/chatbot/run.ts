import type Anthropic from "@anthropic-ai/sdk";
import type { ChatStep, TurnEvent } from "@/components/root/chatbot/types";
import type { FrontStore } from "@/lib/machine/front";
import { defaultScrub } from "@/lib/machine/front";
import type { CreateMessage } from "./claude";
import { spend } from "./claude";
import { replyLang, type ChatLang } from "./language";
import { converse } from "./loop";
import { systemPrompt } from "./prompt";
import type { Knowledge } from "./tools";
import { CHAT_TOOLS, runTool } from "./tools";

export const MAX_MESSAGE_CHARS = 1000;
export const HISTORY = 12;
export const VISITOR_TURNS_PER_DAY = 20;
export const MEMBER_TURNS_PER_DAY = 200;
const TURN_BUDGET_MS = 45_000;

export type Role = "USER" | "ASSISTANT";

/** Saved chats. Every read and write is held to the owner. */
export interface ChatStore {
  find(id: string, ownerKey: string): Promise<{ id: string; title: string | null } | null>;
  create(ownerKey: string, title: string, lang: ChatLang): Promise<{ id: string; title: string | null }>;
  /** The last `take` messages, oldest first. */
  history(threadId: string, take: number): Promise<{ role: Role; content: string }[]>;
  /** The question and its answer in one write; returns the answer's id. */
  saveTurn(threadId: string, turn: { question: string; answer: string; steps: ChatStep[]; lang: ChatLang }): Promise<string>;
}

export interface TurnDeps {
  /** Null when the lane is off. */
  create: CreateMessage | null;
  spendStore: FrontStore;
  cap: number;
  chats: ChatStore;
  knowledge: Knowledge;
  now: () => Date;
}

export interface TurnInput {
  ownerKey: string;
  meterKey: string;
  signedIn: boolean;
  threadId: string | null;
  text: string;
  lang: ChatLang;
}

const titleOf = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
};

/** One turn. Nothing is saved unless it was answered: a question with no answer would sit in the history. */
export async function runTurn(deps: TurnDeps, input: TurnInput, emit: (e: TurnEvent) => void): Promise<void> {
  const { create } = deps;
  if (!create) return emit({ type: "unavailable" });
  const raw = input.text.trim();
  if (!raw || raw.length > MAX_MESSAGE_CHARS) return emit({ type: "error", code: "bad_request" });
  const text = defaultScrub(raw);
  if (text === null) return emit({ type: "error", code: "secret" });

  let thread = input.threadId ? await deps.chats.find(input.threadId, input.ownerKey) : null;
  if (input.threadId && !thread) return emit({ type: "error", code: "not_found" });

  const limit = input.signedIn ? MEMBER_TURNS_PER_DAY : VISITOR_TURNS_PER_DAY;
  if (!(await deps.spendStore.reserveDay(input.meterKey, limit))) return emit({ type: "error", code: "rate_limited" });

  const lang = replyLang(text, input.lang);
  const past = thread ? await deps.chats.history(thread.id, HISTORY) : [];
  const messages: Anthropic.MessageParam[] = past.map((m) => ({ role: m.role === "USER" ? "user" : "assistant", content: m.content }));
  while (messages[0]?.role === "assistant") messages.shift();
  messages.push({ role: "user", content: text });

  const steps: ChatStep[] = [];
  const result = await converse({
    call: (params, timeout) => spend({ create, store: deps.spendStore, cap: deps.cap, now: deps.now() }, params, timeout),
    system: systemPrompt(lang),
    tools: CHAT_TOOLS,
    messages,
    exec: (name, args) => runTool(deps.knowledge, name, args),
    onStep: (name, state, ms) => {
      if (state !== "running") steps.push({ name, ok: state === "done", ms });
      emit({ type: "step", name, state });
    },
    deadline: Date.now() + TURN_BUDGET_MS,
  });
  if (!result.ok) {
    console.warn(`[chatbot] turn not answered: ${result.why}`);
    await deps.spendStore.releaseDay(input.meterKey).catch(() => undefined);
    return emit({ type: "unavailable" });
  }

  thread ??= await deps.chats.create(input.ownerKey, titleOf(text), lang);
  const id = await deps.chats.saveTurn(thread.id, { question: text, answer: result.text, steps, lang });
  emit({ type: "thread", id: thread.id, title: thread.title });
  emit({ type: "reply", id, text: result.text, steps });
}
