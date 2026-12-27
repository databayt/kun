import { describe, expect, it } from "vitest";
import type { TurnEvent } from "@/components/root/chatbot/types";
import type { FrontStore } from "@/lib/machine/front";
import { chatCapMicro, chatCreate, chatEnabled } from "./claude";
import type { ChatMessage } from "./claude";
import { replyLang } from "./language";
import { MAX_TOOL_ROUNDS } from "./loop";
import { VISITOR_TURNS_PER_DAY, runTurn } from "./run";
import type { ChatStore, TurnDeps, TurnInput } from "./run";
import { docHref, docPaths } from "./tools";

const NOW = new Date("2026-12-27T10:00:00.000Z");
const MONTH = "chat-month:2026-12";
const usage = { input_tokens: 1000, output_tokens: 100 };
const says = (text: string): ChatMessage => ({ content: [{ type: "text", text, citations: null }], stop_reason: "end_turn", usage });
const uses = (name: string, input: unknown): ChatMessage => ({ content: [{ type: "tool_use", id: "t1", name, input }], stop_reason: "tool_use", usage });

function setup(answers: (ChatMessage | Error)[], over: Partial<TurnDeps> = {}) {
  const micro = new Map<string, number>();
  const days = new Map<string, number>();
  const spendStore: FrontStore = {
    async reserveDay(k, limit) {
      const n = days.get(k) ?? 0;
      if (n >= limit) return false;
      days.set(k, n + 1);
      return true;
    },
    async releaseDay(k) {
      days.set(k, (days.get(k) ?? 0) - 1);
    },
    async reserveMonth(k, est, cap) {
      const n = micro.get(k) ?? 0;
      if (n + est > cap) return false;
      micro.set(k, n + est);
      return true;
    },
    async adjustMonth(k, d) {
      micro.set(k, (micro.get(k) ?? 0) + d);
    },
    async closeMonth() {},
  };
  const threads: { id: string; ownerKey: string; title: string; messages: { role: "USER" | "ASSISTANT"; content: string }[] }[] = [];
  const chats: ChatStore = {
    async find(id, ownerKey) {
      return threads.find((t) => t.id === id && t.ownerKey === ownerKey) ?? null;
    },
    async create(ownerKey, title) {
      const t = { id: `th${threads.length + 1}`, ownerKey, title, messages: [] };
      threads.push(t);
      return t;
    },
    async history(id, take) {
      return threads.find((t) => t.id === id)!.messages.slice(-take);
    },
    async saveTurn(id, { question, answer }) {
      threads.find((t) => t.id === id)!.messages.push({ role: "USER", content: question }, { role: "ASSISTANT", content: answer });
      return "m1";
    },
  };
  const sent: Record<string, unknown>[] = [];
  const scopes: (readonly string[])[] = [];
  const queue = [...answers];
  const deps: TurnDeps = {
    create: async (params) => {
      sent.push(structuredClone(params));
      const a = queue.length > 1 ? queue.shift()! : queue[0];
      if (a instanceof Error) throw a;
      return a;
    },
    spendStore,
    cap: 5e6,
    chats,
    knowledge: {
      async search(o) {
        scopes.push(o.scopes);
        return [{ title: "Keywords", heading: "", path: "kun/content/docs/keywords.mdx", url: null, source: "kun/docs", scope: "public", excerpt: "say it" }];
      },
      async read(_p, s) {
        scopes.push(s);
        return null;
      },
    },
    now: () => NOW,
    ...over,
  };
  const turn = async (input: Partial<TurnInput> = {}) => {
    const events: TurnEvent[] = [];
    await runTurn(deps, { ownerKey: "a:1", meterKey: "chat-day:x", signedIn: false, threadId: null, text: "what is kun?", lang: "en", ...input }, (e) => events.push(e));
    return events;
  };
  return { turn, threads, micro, days, sent, scopes };
}

describe("the lane switch", () => {
  it("needs its own key and its own switch, and no other key turns it on", () => {
    expect(chatEnabled({ KUN_CHAT_ENABLED: "1", KUN_CHAT_ANTHROPIC_API_KEY: "k" })).toBe(true);
    for (const env of [{}, { KUN_CHAT_ENABLED: "1" }, { KUN_CHAT_ANTHROPIC_API_KEY: "k" }, { KUN_CHAT_ENABLED: "1", ANTHROPIC_API_KEY: "k", FRONT_ANTHROPIC_API_KEY: "k" }]) {
      expect(chatCreate(env)).toBeNull();
    }
  });
  it("never lets the cap pass $10", () => {
    expect(chatCapMicro({})).toBe(5e6);
    expect(chatCapMicro({ KUN_CHAT_CAP_USD: "500" })).toBe(10e6);
    expect(chatCapMicro({ KUN_CHAT_CAP_USD: "x" })).toBe(5e6);
    expect(chatCapMicro({ KUN_CHAT_CAP_USD: "0" })).toBe(0);
  });
});

describe("a turn", () => {
  it("searches public docs only, answers, saves both sides and records the real cost", async () => {
    const s = setup([uses("search_docs", { query: "keywords" }), says("Kun is an engine.")]);
    const events = await s.turn();
    expect(events.map((e) => (e.type === "step" ? `step:${e.state}` : e.type))).toEqual(["step:running", "step:done", "thread", "reply"]);
    expect(s.scopes).toEqual([["public"]]);
    expect(JSON.stringify(s.sent[1].messages)).toContain("/en/docs/keywords");
    expect(s.threads[0].messages.map((m) => m.role)).toEqual(["USER", "ASSISTANT"]);
    expect(s.micro.get(MONTH)).toBe(300); // two calls of 1000 in, 100 out
  });

  it("is unavailable when the lane is off, spending and saving nothing", async () => {
    const s = setup([says("x")], { create: null });
    expect(await s.turn()).toEqual([{ type: "unavailable" }]);
    expect(s.days.size + s.micro.size + s.threads.length).toBe(0);
  });

  it("makes no call over the cap, and gives the day's turn back", async () => {
    const s = setup([says("x")], { cap: 10 });
    expect(await s.turn()).toEqual([{ type: "unavailable" }]);
    expect(s.sent).toHaveLength(0);
    expect(s.threads).toHaveLength(0);
    expect(s.days.get("chat-day:x")).toBe(0);
  });

  it("saves nothing when the model fails", async () => {
    const s = setup([new Error("down")]);
    expect(await s.turn()).toEqual([{ type: "unavailable" }]);
    expect(s.threads).toHaveLength(0);
  });

  it("stops a visitor at the daily limit", async () => {
    const s = setup([says("x")]);
    for (let i = 0; i < VISITOR_TURNS_PER_DAY; i++) expect((await s.turn()).at(-1)?.type).toBe("reply");
    expect(await s.turn()).toEqual([{ type: "error", code: "rate_limited" }]);
  });

  it("refuses another person's chat before spending", async () => {
    const s = setup([says("x")]);
    await s.turn();
    expect(await s.turn({ threadId: "th1", ownerKey: "a:2" })).toEqual([{ type: "error", code: "not_found" }]);
    expect(s.sent).toHaveLength(1);
  });

  it("carries the history of its own chat", async () => {
    const s = setup([says("first"), says("second")]);
    await s.turn();
    await s.turn({ threadId: "th1", text: "and then?" });
    expect((s.sent[1].messages as { content: string }[]).map((m) => m.content)).toEqual(["what is kun?", "first", "and then?"]);
  });

  it("forces an answer after the last tool round", async () => {
    const s = setup([uses("search_docs", { query: "x" })]);
    expect((await s.turn()).at(-1)).toEqual({ type: "unavailable" });
    expect(s.sent).toHaveLength(MAX_TOOL_ROUNDS + 1);
    expect(s.sent.at(-1)!.tool_choice).toEqual({ type: "none" });
  });
});

describe("docs paths", () => {
  it("links to /en/docs, where every page is served", () => {
    expect(docHref("kun/content/docs/machine/chat.mdx")).toBe("/en/docs/machine/chat");
    expect(docHref("kun/content/docs/contracts.ar.mdx")).toBe("/en/docs/contracts.ar");
    expect(docHref("kun/content/docs/index.mdx")).toBe("/en/docs");
    expect(docHref("kun/content/docs/sales/index.mdx")).toBe("/en/docs/sales");
    expect(docHref("kun/.claude/memory/facts/x.md")).toBeNull();
  });
  it("reads only docs paths", () => {
    expect(docPaths("/en/docs/machine/chat")).toEqual(["kun/content/docs/machine/chat.mdx", "kun/content/docs/machine/chat/index.mdx"]);
    expect(docPaths("https://kun.databayt.org/en/docs")).toEqual(["kun/content/docs/index.mdx"]);
    for (const p of ["kun/.claude/memory/facts/x.md", "/en/docs/../../secret", "https://evil.example/en/docs/x"]) expect(docPaths(p)).toBeNull();
  });
});

it("answers in the script the person wrote", () => {
  expect(replyLang("ما هو Kun؟", "en")).toBe("ar");
  expect(replyLang("what is كن?", "ar")).toBe("en");
  expect(replyLang("12", "ar")).toBe("ar");
});
