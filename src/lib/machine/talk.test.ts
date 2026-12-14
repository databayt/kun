import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import type { TalkEvent } from "./contract";
import { SUBDEPARTMENTS, talkRequestSchema } from "./contract";
import type { FrontStore } from "./front";
import {
  TALK_DAILY_CALLS,
  TALK_SYSTEM,
  buildTalkParams,
  handoffDept,
  runTalk,
} from "./talk";
import type { TalkDeps, TalkStream, TalkStreamEvent } from "./talk";

const NOW = new Date("2026-12-12T10:00:00.000Z");
const ON = { FRONT_HAIKU_ENABLED: "1", FRONT_ANTHROPIC_API_KEY: "sk-test" };
const BODY = { text: "hello there", lang: "en", history: [] };

/** The `timing` event of a turn run on a clock that never moves, with no brief or search wired and 1000 input tokens. */
const TIMING: TalkEvent = {
  type: "timing",
  ms: { auth: 0, brief: 0, notes: 0, ledger: 0, model: 0, total: 0 },
  brief: "none",
  notes: "off",
  tokens: { in: 1000, read: 0, write: 0 },
};

function fakeStore(over: Partial<FrontStore> = {}) {
  const rows = new Map<
    string,
    { micro: number; calls: number; closed: boolean }
  >();
  const row = (k: string) =>
    rows.get(k) ?? rows.set(k, { micro: 0, calls: 0, closed: false }).get(k)!;
  const store: FrontStore = {
    async reserveDay(k, limit) {
      const r = row(k);
      if (r.calls >= limit) return false;
      r.calls++;
      return true;
    },
    async releaseDay(k) {
      row(k).calls = Math.max(0, row(k).calls - 1);
    },
    async reserveMonth(k, est, cap) {
      const r = row(k);
      if (r.closed || r.micro + est > cap) return false;
      r.micro += est;
      return true;
    },
    async adjustMonth(k, d) {
      row(k).micro = Math.max(0, row(k).micro + d);
    },
    async closeMonth(k) {
      row(k).closed = true;
    },
    ...over,
  };
  return { store, rows };
}

const text = (t: string, i = 0): TalkStreamEvent[] => [
  { type: "content_block_start", index: i, content_block: { type: "text" } },
  {
    type: "content_block_delta",
    index: i,
    delta: { type: "text_delta", text: t },
  },
  { type: "content_block_stop", index: i },
];
const handoff = (json: string[], i = 1): TalkStreamEvent[] => [
  {
    type: "content_block_start",
    index: i,
    content_block: { type: "tool_use", name: "handoff" },
  },
  ...json.map((p): TalkStreamEvent => ({
    type: "content_block_delta",
    index: i,
    delta: { type: "input_json_delta", partial_json: p },
  })),
  { type: "content_block_stop", index: i },
];
const turn = (...blocks: TalkStreamEvent[][]): TalkStreamEvent[] => [
  {
    type: "message_start",
    message: { usage: { input_tokens: 1000, output_tokens: 1 } },
  },
  ...blocks.flat(),
  { type: "message_delta", usage: { output_tokens: 100 } },
  { type: "message_stop" },
];

function setup(
  answer:
    TalkStreamEvent[] | Error | { events: TalkStreamEvent[]; thenThrow: Error },
  env: Record<string, string | undefined> = ON,
  storeOver: Partial<FrontStore> = {},
  scrub?: TalkDeps["scrub"],
) {
  const calls: Record<string, unknown>[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const stream: TalkStream = async (params, opts) => {
    calls.push(params);
    signals.push(opts.signal);
    if (answer instanceof Error) throw answer;
    const events = Array.isArray(answer) ? answer : answer.events;
    const after = Array.isArray(answer) ? null : answer.thenThrow;
    return (async function* () {
      for (const e of events) yield e;
      if (after) throw after;
    })();
  };
  const { store, rows } = fakeStore(storeOver);
  const deps: TalkDeps = {
    env,
    stream: () => stream,
    store,
    now: () => NOW,
    log: () => undefined,
    scrub,
    clock: () => 0,
  };
  const run = async (
    body: unknown = BODY,
    login = "ali",
  ): Promise<TalkEvent[]> => {
    const out: TalkEvent[] = [];
    for await (const e of runTalk(deps, login, body)) out.push(e);
    return out;
  };
  return { calls, signals, rows, run };
}

describe("the lane switch", () => {
  it("answers off, with no call and no spend, when the lane is off or has no key", async () => {
    for (const env of [
      { FRONT_ANTHROPIC_API_KEY: "k" },
      { FRONT_HAIKU_ENABLED: "1" },
      { FRONT_HAIKU_ENABLED: "0", FRONT_ANTHROPIC_API_KEY: "k" },
    ]) {
      const t = setup(turn(text("hi")), env);
      expect(await t.run()).toEqual([{ type: "error", reason: "off" }]);
      expect(t.calls).toHaveLength(0);
      expect(t.rows.size).toBe(0);
    }
  });
});

describe("the cap", () => {
  it("refuses with cap when the month is full: the call started in parallel is aborted, nothing is said, the day is given back", async () => {
    const t = setup(turn(text("hi")), { ...ON, FRONT_CAP_USD: "0.0001" });
    expect(await t.run()).toEqual([{ type: "error", reason: "cap" }]);
    expect(t.signals).toHaveLength(1);
    expect(t.signals[0]?.aborted).toBe(true);
    expect(t.rows.get("talkday:2026-12-12:ali")?.calls).toBe(0);
  });

  it("asks the model before the budget rows answer (kun#448)", async () => {
    let calledFirst: boolean | null = null;
    const t = setup(turn(text("hi")), ON, {
      reserveDay: async () => {
        calledFirst = t.calls.length === 1;
        return true;
      },
    });
    expect((await t.run()).at(-1)).toEqual({ type: "done" });
    expect(calledFirst).toBe(true);
    expect(t.signals[0]?.aborted).toBe(false);
  });

  it("gives the month back when the day is full", async () => {
    const t = setup(turn(text("hi")), ON, { reserveDay: async () => false });
    expect(await t.run()).toEqual([{ type: "error", reason: "cap" }]);
    expect(t.signals[0]?.aborted).toBe(true);
    expect(t.rows.get("month:2026-12")?.micro).toBe(0);
  });

  it("shares the front lane's month row and settles the real cost against the estimate", async () => {
    const t = setup(turn(text("hi")));
    expect((await t.run()).at(-1)).toEqual({ type: "done" });
    // 1000 input * 0.1 + 100 output * 0.5 = 150 micro-dollars
    expect(t.rows.get("month:2026-12")?.micro).toBe(150);
    expect(t.rows.get("talkday:2026-12-12:ali")?.calls).toBe(1);
  });

  it("holds a login to its own daily calls", async () => {
    const t = setup(turn(text("hi")));
    for (let i = 0; i < TALK_DAILY_CALLS; i++)
      expect((await t.run()).at(-1)).toEqual({ type: "done" });
    expect(await t.run()).toEqual([{ type: "error", reason: "cap" }]);
    expect((await t.run(BODY, "sara")).at(-1)).toEqual({ type: "done" });
  });

  it("aborts the call and gives the day back when the ledger fails", async () => {
    const t = setup(turn(text("hi")), ON, {
      reserveMonth: async () => {
        throw new Error("db");
      },
    });
    expect(await t.run()).toEqual([{ type: "error", reason: "model_error" }]);
    expect(t.signals[0]?.aborted).toBe(true);
    expect(t.rows.get("talkday:2026-12-12:ali")?.calls).toBe(0);
  });
});

describe("invalid input", () => {
  it("rejects bad bodies with invalid, without a call or spend", async () => {
    const long = "x".repeat(2001);
    const bodies: unknown[] = [
      null,
      {},
      { ...BODY, text: "" },
      { ...BODY, text: "   " },
      { ...BODY, text: long },
      { ...BODY, lang: "fr" },
      { ...BODY, lang: undefined },
      {
        ...BODY,
        history: Array.from({ length: 21 }, () => ({
          role: "user",
          text: "a",
        })),
      },
      { ...BODY, history: [{ role: "system", text: "a" }] },
      { ...BODY, history: [{ role: "user", text: long }] },
    ];
    for (const b of bodies) {
      const t = setup(turn(text("hi")));
      expect(await t.run(b)).toEqual([{ type: "error", reason: "invalid" }]);
      expect(t.calls).toHaveLength(0);
      expect(t.rows.size).toBe(0);
    }
  });

  it("accepts a null language, a department, a repo and 20 history items", () => {
    const ok = talkRequestSchema.safeParse({
      text: "x",
      lang: null,
      dept: "tech",
      repo: "kun",
      history: Array.from({ length: 20 }, () => ({
        role: "assistant",
        text: "a",
      })),
    });
    expect(ok.success).toBe(true);
  });
});

describe("the stream", () => {
  it("passes deltas through in order, then done", async () => {
    const t = setup(
      turn([...text("Hello"), ...text(", ", 1), ...text("friend.", 2)]),
    );
    expect(await t.run()).toEqual([
      { type: "delta", text: "Hello" },
      TIMING,
      { type: "delta", text: ", " },
      { type: "delta", text: "friend." },
      { type: "done" },
    ]);
  });

  it("turns the handoff tool call into a handoff event after the spoken sentence", async () => {
    const t = setup(
      turn(
        text("I'll send that to tech."),
        handoff(['{"dept":"te', 'ch","text":"Fix the students table"}']),
      ),
    );
    expect(await t.run({ ...BODY, text: "fix the students table" })).toEqual([
      { type: "delta", text: "I'll send that to tech." },
      TIMING,
      { type: "handoff", dept: "tech", text: "Fix the students table" },
      { type: "done" },
    ]);
  });

  it("sends a handoff for a sub-department to its department (kun#471)", async () => {
    for (const [named, owner] of [
      ["web", "tech"],
      ["Mobile", "tech"],
      [" social ", "marketing"],
      ["tech", "tech"],
    ]) {
      const t = setup(
        turn(text("ok."), handoff([JSON.stringify({ dept: named, text: "Fix it" })])),
      );
      expect(await t.run()).toEqual([
        { type: "delta", text: "ok." },
        TIMING,
        { type: "handoff", dept: owner, text: "Fix it" },
        { type: "done" },
      ]);
    }
    for (const [sub, owner] of Object.entries(SUBDEPARTMENTS))
      expect(handoffDept(sub)).toBe(owner);
    for (const bad of ["cooking", "", 7, null, undefined, "constructor", "toString"])
      expect(handoffDept(bad)).toBeNull();
  });

  it("drops a handoff to a department that does not exist or with broken JSON", async () => {
    for (const parts of [
      ['{"dept":"cooking","text":"x"}'],
      ['{"dept":"tech"'],
      ['{"dept":"tech","text":"  "}'],
    ]) {
      const t = setup(turn(text("ok."), handoff(parts)));
      expect(await t.run()).toEqual([
        { type: "delta", text: "ok." },
        TIMING,
        { type: "done" },
      ]);
    }
  });

  it("sends the front lane's model, the handoff tool, and only named fields", async () => {
    const t = setup(turn(text("hi")));
    await t.run({
      ...BODY,
      model: "claude-opus-5-5",
      system: "evil",
      dept: "sales",
      history: [
        { role: "assistant", text: "stale" },
        { role: "user", text: "q" },
        { role: "assistant", text: "a" },
      ],
    });
    const p = t.calls[0] as {
      model: string;
      max_tokens: number;
      system: string;
      tools: { name: string }[];
      messages: { role: string; content: string }[];
    };
    expect(p.model).toBe("claude-haiku-5-5");
    expect(p.max_tokens).toBe(300);
    expect(p.system).not.toContain("evil");
    expect(p.system).toContain("sales");
    expect(p.tools.map((x) => x.name)).toEqual(["handoff"]);
    expect(p.messages.map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]); // the leading assistant turn is dropped
  });
});

describe("errors", () => {
  const api = (status: number, message = "x") =>
    new Anthropic.APIError(
      status,
      { error: { message } },
      message,
      new Headers(),
    );

  it("answers model_error and gives the reservation back when the API refuses the call", async () => {
    const t = setup(api(500));
    expect(await t.run()).toEqual([{ type: "error", reason: "model_error" }]);
    expect(t.rows.get("month:2026-12")?.micro).toBe(0);
    expect(t.rows.get("talkday:2026-12-12:ali")?.calls).toBe(0);
  });

  it("answers billing and closes the month for every later call", async () => {
    const t = setup(api(400, "Your credit balance is too low"));
    expect(await t.run()).toEqual([{ type: "error", reason: "billing" }]);
    expect(t.rows.get("month:2026-12")?.closed).toBe(true);
    expect(await t.run()).toEqual([{ type: "error", reason: "cap" }]);
  });

  it("answers model_error on a timeout and keeps the estimate held", async () => {
    const t = setup(new Anthropic.APIConnectionTimeoutError());
    expect(await t.run()).toEqual([{ type: "error", reason: "model_error" }]);
    expect(t.rows.get("month:2026-12")?.micro).toBeGreaterThan(0);
  });

  it("ends with one error after deltas when the stream breaks midway", async () => {
    const t = setup({
      events: text("Hel"),
      thenThrow: new Error("socket closed"),
    });
    expect(await t.run()).toEqual([
      { type: "delta", text: "Hel" },
      { ...TIMING, tokens: { in: 0, read: 0, write: 0 } },
      { type: "error", reason: "model_error" },
    ]);
  });
});

describe("redaction", () => {
  it("scrubs the text and every history item before they leave", async () => {
    const t = setup(turn(text("hi")), ON, {}, (s) =>
      s.replaceAll("SECRET", "[redacted]"),
    );
    await t.run({
      ...BODY,
      text: "my SECRET is here",
      history: [
        { role: "user", text: "old SECRET" },
        { role: "assistant", text: "ok" },
      ],
    });
    expect(JSON.stringify(t.calls[0])).not.toContain("SECRET");
    expect(JSON.stringify(t.calls[0])).toContain("[redacted]");
  });

  it("refuses with invalid, and no call, when something still looks like a secret", async () => {
    const t = setup(turn(text("hi")), ON, {}, () => null);
    expect(await t.run()).toEqual([{ type: "error", reason: "invalid" }]);
    expect(t.calls).toHaveLength(0);
    expect(t.rows.size).toBe(0);
  });

  it("redacts a real key shape with the default scrub", async () => {
    const t = setup(turn(text("hi")));
    await t.run({
      ...BODY,
      text: "use ghp_abcdefghijklmnopqrstuvwxyz0123456789 please",
    });
    expect(JSON.stringify(t.calls[0] ?? "")).not.toContain(
      "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    );
  });
});

describe("company brief (kun#444)", () => {
  it("is appended to the system prompt when given, and absent otherwise", () => {
    expect(
      (
        buildTalkParams([], "en", "tech", "kun", "Sprint 4") as {
          system: string;
        }
      ).system,
    ).toContain("Company context (may be out of date): Sprint 4");
    expect(
      (buildTalkParams([], "en") as { system: string }).system,
    ).not.toContain("Company context");
  });
});

describe("runTalk brief dep (kun#444)", () => {
  const go = async (brief: TalkDeps["brief"]) => {
    const calls: Record<string, unknown>[] = [];
    const stream: TalkStream = async (p) => {
      calls.push(p);
      return (async function* () {
        for (const e of [
          {
            type: "message_start",
            message: { usage: { input_tokens: 10, output_tokens: 1 } },
          },
          ...text("hi"),
          { type: "message_stop" },
        ] as TalkStreamEvent[])
          yield e;
      })();
    };
    const { store } = fakeStore();
    const out: TalkEvent[] = [];
    for await (const e of runTalk(
      {
        env: ON,
        stream: () => stream,
        store,
        now: () => NOW,
        log: () => undefined,
        brief,
      },
      "ali",
      BODY,
    ))
      out.push(e);
    return { calls, out };
  };
  it("puts the brief in the system prompt", async () => {
    const { calls } = await go(async () => "Sprint 4");
    expect(String(calls[0].system)).toContain(
      "Company context (may be out of date): Sprint 4",
    );
  });
  it("a failing brief does not fail the turn", async () => {
    const { calls, out } = await go(async () => {
      throw new Error("db down");
    });
    expect(out.at(-1)).toEqual({ type: "done" });
    expect(String(calls[0].system)).not.toContain("Company context");
  });
});

describe("runTalk question context (kun#449)", () => {
  const go = async (context: TalkDeps["context"]) => {
    const calls: Record<string, unknown>[] = [];
    const asked: string[] = [];
    const stream: TalkStream = async (p) => {
      calls.push(p);
      return (async function* () {
        for (const e of [
          {
            type: "message_start",
            message: { usage: { input_tokens: 10, output_tokens: 1 } },
          },
          ...text("hi"),
          { type: "message_stop" },
        ] as TalkStreamEvent[])
          yield e;
      })();
    };
    const { store } = fakeStore();
    const out: TalkEvent[] = [];
    const spy: TalkDeps["context"] =
      context && (async (q) => (asked.push(q.text), context(q)));
    const started = Date.now();
    for await (const e of runTalk(
      {
        env: ON,
        stream: () => stream,
        store,
        now: () => NOW,
        log: () => undefined,
        context: spy,
      },
      "ali",
      BODY,
    ))
      out.push(e);
    return { calls, out, asked, ms: Date.now() - started };
  };
  it("searches with the person's words and puts what it found in the system prompt", async () => {
    const { calls, asked } = await go(async () => "Sprint 7: voice speed");
    expect(asked).toEqual(["hello there"]);
    expect(String(calls[0].system)).toContain("found for this question");
    expect(String(calls[0].system)).toContain("Sprint 7: voice speed");
  });
  it("a failing or empty search leaves the prompt without it and the turn goes on", async () => {
    for (const context of [
      async () => null,
      async () => {
        throw new Error("db");
      },
    ]) {
      const { calls, out } = await go(context);
      expect(out.at(-1)).toEqual({ type: "done" });
      expect(String(calls[0].system)).not.toContain("found for this question");
    }
  });
  it("a slow search is not waited for past its limit", async () => {
    const { out, calls, ms } = await go(
      () => new Promise((r) => setTimeout(() => r("SLOW-NOTES-MARKER"), 5_000)),
    );
    expect(out.at(-1)).toEqual({ type: "done" });
    expect(String(calls[0].system)).not.toContain("SLOW-NOTES-MARKER");
    expect(ms).toBeLessThan(2_000);
  });
});

describe("the selection reaches the brain (kun#449)", () => {
  it("names the block, repo and department, narrowest first", () => {
    const sys = String(
      (
        buildTalkParams([], "en", "tech", "hogwarts", null, null, {
          block: "admission",
        }) as { system: string }
      ).system,
    );
    expect(sys).toContain(
      "the admission block, in the hogwarts repo, in the tech department",
    );
  });
  it("accepts a sub-department and block in the request and drops odd ones", () => {
    expect(
      talkRequestSchema.safeParse({
        text: "hi",
        lang: "en",
        history: [],
        sub: "web",
        block: "admission",
      }).data,
    ).toMatchObject({ sub: "web", block: "admission" });
    const odd = talkRequestSchema.safeParse({
      text: "hi",
      lang: "en",
      history: [],
      block: "a b",
    });
    expect(odd.success).toBe(true);
    expect(odd.data?.block).toBeUndefined();
  });
});

describe("a place never refuses a turn (kun#461: the app sends null for nothing selected)", () => {
  const NOWHERE = { dept: null, repo: null, sub: null, block: null };

  it("reads null place fields as absent, and keeps the ones that are set", () => {
    const none = talkRequestSchema.safeParse({ ...BODY, ...NOWHERE });
    expect(none.success).toBe(true);
    expect(none.data?.dept).toBeUndefined();
    expect(none.data?.repo).toBeUndefined();
    expect(none.data?.sub).toBeUndefined();
    expect(none.data?.block).toBeUndefined();
    const some = talkRequestSchema.safeParse({
      ...BODY,
      dept: "marketing",
      repo: "hogwarts",
      sub: null,
      block: null,
    });
    expect(some.data).toMatchObject({ dept: "marketing", repo: "hogwarts" });
    expect(some.data?.sub).toBeUndefined();
    expect(some.data?.block).toBeUndefined();
  });

  it("answers a turn asked from nowhere, with the model called once", async () => {
    const t = setup(turn(text("hi")));
    expect(await t.run({ ...BODY, ...NOWHERE })).toEqual([
      { type: "delta", text: "hi" },
      TIMING,
      { type: "done" },
    ]);
    expect(t.calls).toHaveLength(1);
  });

  it("drops a department outside the eight and a repo with an odd name, and still answers", async () => {
    const parsed = talkRequestSchema.safeParse({
      ...BODY,
      dept: "cooking",
      repo: "a b",
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.dept).toBeUndefined();
    expect(parsed.data?.repo).toBeUndefined();
    const t = setup(turn(text("hi")));
    expect(await t.run({ ...BODY, dept: "cooking", repo: "a b" })).toEqual([
      { type: "delta", text: "hi" },
      TIMING,
      { type: "done" },
    ]);
  });

  it("still refuses a bad text, language or history", () => {
    expect(
      talkRequestSchema.safeParse({ ...BODY, ...NOWHERE, text: "" }).success,
    ).toBe(false);
    expect(
      talkRequestSchema.safeParse({ ...BODY, ...NOWHERE, lang: "fr" }).success,
    ).toBe(false);
    expect(
      talkRequestSchema.safeParse({
        ...BODY,
        ...NOWHERE,
        history: [{ role: "system", text: "a" }],
      }).success,
    ).toBe(false);
  });
});

describe("no thinking on the voice (Haiku 5.5 cut answers short)", () => {
  it("turns thinking off at low effort", () => {
    const p = buildTalkParams([], "en") as {
      thinking: unknown;
      output_config: unknown;
    };
    expect(p.thinking).toEqual({ type: "disabled" });
    expect(p.output_config).toEqual({ effort: "low" });
  });
});

describe("an empty reply (kun#449)", () => {
  it("is a model_error so the app answers on-device, and still settles the cost", async () => {
    const t = setup(
      [
        {
          type: "message_start",
          message: { usage: { input_tokens: 10, output_tokens: 0 } },
        },
        { type: "message_delta", delta: { stop_reason: "refusal" } },
        { type: "message_stop" },
      ] as TalkStreamEvent[],
      ON,
    );
    expect((await t.run()).at(-1)).toEqual({
      type: "error",
      reason: "model_error",
    });
  });
});

describe("the spoken style (natural voice)", () => {
  it("talks Sudanese by default, keeps names in English, and carries examples in both languages", () => {
    expect(TALK_SYSTEM).toContain("Sudanese colloquial");
    expect(TALK_SYSTEM).toContain("Keep product names in English");
    expect(TALK_SYSTEM).toContain("Yes, it's live.");
    expect(TALK_SYSTEM).toContain("داير تعرف");
  });
  it("does not read out issue numbers or restate the selection", () => {
    expect(TALK_SYSTEM).toContain("never by its issue number");
    expect(TALK_SYSTEM).toContain("never open with a restatement");
    expect(TALK_SYSTEM).toContain("Say just that sentence: never say that it is real work");
  });
});

describe("the language is the last word (an Arabic question got an English answer)", () => {
  it("ends the system prompt with the turn's language", () => {
    expect(
      String(
        (
          buildTalkParams([], "ar", "tech", undefined, "Sprint 4") as {
            system: string;
          }
        ).system,
      ).endsWith("Answer this turn in Sudanese Arabic."),
    ).toBe(true);
    expect(
      String((buildTalkParams([], "en") as { system: string }).system).endsWith(
        "Answer this turn in English.",
      ),
    ).toBe(true);
  });
});

describe("the timing event (where a turn's wait went)", () => {
  const timings = (out: TalkEvent[]) => out.filter((e) => e.type === "timing");
  const kinds = (out: TalkEvent[]) => out.map((e) => e.type);

  it("comes once, right after the first word, before the rest", async () => {
    const t = setup(turn([...text("a"), ...text("b", 1), ...text("c", 2)]));
    expect(kinds(await t.run())).toEqual([
      "delta",
      "timing",
      "delta",
      "delta",
      "done",
    ]);
  });

  it("follows a handoff that came with no text, before done", async () => {
    const t = setup(turn(handoff(['{"dept":"tech","text":"Fix it"}'])));
    expect(kinds(await t.run())).toEqual(["handoff", "timing", "done"]);
  });

  it("is not sent on a turn refused or broken before any words", async () => {
    const api = new Anthropic.APIError(500, { error: { message: "x" } }, "x", new Headers());
    const runs = [
      setup(turn(text("hi")), {}),
      setup(turn(text("hi")), ON, {}, () => null),
      setup(turn(text("hi")), { ...ON, FRONT_CAP_USD: "0.0001" }),
      setup(turn(text("hi")), ON, { reserveDay: async () => false }),
      setup(api),
      setup([
        { type: "message_start", message: { usage: { input_tokens: 5 } } },
        { type: "message_stop" },
      ]),
    ];
    for (const r of runs) expect(timings(await r.run())).toEqual([]);
    expect(timings(await setup(turn(text("hi"))).run({}))).toEqual([]);
  });

  /** Runs a turn on a clock the fakes move: brief 3, ledger 96, the stream 544 more before its first word. */
  const timed = async (
    over: Partial<TalkDeps>,
    usage: Record<string, number> = { input_tokens: 3120, cache_read_input_tokens: 7, cache_creation_input_tokens: 9 },
    body: unknown = BODY,
  ) => {
    let t = 1_000;
    const { store } = fakeStore({
      reserveDay: async () => ((t += 96), true),
    });
    const stream: TalkStream = async () =>
      (async function* () {
        yield { type: "message_start", message: { usage } };
        t += 544;
        yield* text("hi");
      })();
    const lines: Record<string, unknown>[] = [];
    const out: TalkEvent[] = [];
    for await (const e of runTalk(
      {
        env: ON,
        stream: () => stream,
        store,
        now: () => NOW,
        log: (l) => lines.push(l),
        clock: () => t,
        arrived: 960,
        authMs: 41,
        ...over,
        brief: over.brief && ((who, seen) => ((t += 3), over.brief!(who, seen))),
        context:
          over.context && ((q) => ((t += 182), over.context!(q))),
      },
      "ali",
      body,
    ))
      out.push(e);
    return { out, lines };
  };

  it("carries the six numbers the clock says, and the tokens from message_start", async () => {
    const { out } = await timed({ brief: async (_w, seen) => (seen?.("memory"), "B") });
    // brief 3; ledger 96 (day) ; model = ledger 96 + stream 544; total from `arrived` (960) to the first word (1643)
    expect(timings(out)).toEqual([
      {
        type: "timing",
        ms: { auth: 41, brief: 3, notes: 0, ledger: 96, model: 640, total: 683 },
        brief: "memory",
        notes: "off",
        tokens: { in: 3120, read: 7, write: 9 },
      },
    ]);
  });

  it("measures the knowledge search on its own", async () => {
    const { out } = await timed({ context: async () => "Sprint 7" });
    expect(timings(out)[0]).toMatchObject({
      ms: { notes: 182 },
      notes: "hit",
      brief: "none",
    });
  });

  it("falls back to the function's own start and zero auth when the route passes nothing", async () => {
    const { out } = await timed({ arrived: undefined, authMs: undefined });
    expect(timings(out)[0]).toMatchObject({
      ms: { auth: 0, total: 640 },
    });
  });

  it("passes the brief's source through, and calls a brief that is not reported none", async () => {
    for (const from of ["memory", "shared", "stale", "built", "fallback"] as const) {
      const { out } = await timed({ brief: async (_w, seen) => (seen?.(from), "B") });
      expect(timings(out)[0]).toMatchObject({ brief: from });
    }
    const { out } = await timed({ brief: async () => "B" });
    expect(timings(out)[0]).toMatchObject({ brief: "none" });
  });

  it("calls a brief that throws or passes its limit late, even when it reported a source", async () => {
    const thrown = await timed({
      brief: async (_w, seen) => {
        seen?.("built");
        throw new Error("db");
      },
    });
    expect(timings(thrown.out)[0]).toMatchObject({ brief: "late" });
    const slow = await timed({ brief: () => new Promise(() => undefined) });
    expect(timings(slow.out)[0]).toMatchObject({ brief: "late" });
  }, 10_000);

  it("names the search: hit, none, late, off", async () => {
    const note = async (over: Partial<TalkDeps>) =>
      (timings((await timed(over)).out)[0] as { notes: string }).notes;
    expect(await note({ context: async () => "found" })).toBe("hit");
    expect(await note({ context: async () => null })).toBe("none");
    expect(await note({ context: async () => "  " })).toBe("none");
    expect(
      await note({
        context: async () => {
          throw new Error("db");
        },
      }),
    ).toBe("late");
    expect(await note({ context: () => new Promise(() => undefined) })).toBe("late");
    expect(await note({})).toBe("off");
  });

  it("puts the same numbers and codes on the ok line, and none of the words", async () => {
    const { lines } = await timed({
      brief: async (_w, seen) => (seen?.("shared"), "SECRET-BRIEF-TEXT"),
      context: async () => "SECRET-NOTES-TEXT",
    });
    const ok = lines.find((l) => l.reason === "ok");
    expect(ok).toMatchObject({
      cacheRead: 7,
      cacheWrite: 9,
      brief: "shared",
      notes: "hit",
      t: { auth: 41 },
    });
    const json = JSON.stringify(lines);
    expect(json).not.toContain("SECRET");
    expect(json).not.toContain("hi\"");
  });

  it("names the instance that answered when the route counts it, on the event and the ok line", async () => {
    const { out, lines } = await timed({ inst: { n: 1, age: 0 } });
    expect(timings(out)[0]).toMatchObject({ inst: { n: 1, age: 0 } });
    expect(lines.find((l) => l.reason === "ok")).toMatchObject({
      inst: { n: 1, age: 0 },
    });
  });

  it("leaves the instance out when nothing counted it", async () => {
    const { out } = await timed({});
    expect(timings(out)[0]).not.toHaveProperty("inst");
  });

  it("puts a count on the ok line, and none of the chat's words, screen or time", async () => {
    const { lines } = await timed({}, undefined, {
      ...BODY,
      screen: "SCREENNAME",
      time: "2026-12-14T16:45+02:00",
      chat: [{ role: "user", text: "CHATWORDS" }],
    });
    expect(lines.find((l) => l.reason === "ok")).toMatchObject({ chat: 1 });
    const json = JSON.stringify(lines);
    for (const w of ["CHATWORDS", "SCREENNAME", "16:45", "2026-12-14"]) expect(json).not.toContain(w);
  });
});

describe("what is on screen (kun#470)", () => {
  const SCREEN = {
    screen: "chat/new",
    time: "2026-12-14T16:45+02:00",
    chat: [
      { role: "user", text: "first" },
      { role: "assistant", text: "second" },
    ],
  };
  const sent = (t: { calls: Record<string, unknown>[] }) =>
    t.calls[0].messages as { role: string; content: string }[];

  it("puts the block at the start of the last user message, and the words at its end", async () => {
    const t = setup(turn(text("hi")));
    await t.run({ ...BODY, ...SCREEN });
    const last = sent(t)[sent(t).length - 1];
    expect(last.role).toBe("user");
    expect(last.content.startsWith("On screen now (from the Kun app).")).toBe(true);
    expect(last.content).toContain("Screen: chat/new");
    expect(last.content).toContain("Local time: Monday 14 December 2026, 16:45 (UTC+02:00)");
    expect(last.content).toContain("person: first\nassistant: second\n---");
    expect(last.content.endsWith("---\n\nhello there")).toBe(true);
  });

  it("sends the same messages as before when a turn carries none of it", async () => {
    const t = setup(turn(text("hi")));
    await t.run();
    expect(sent(t)).toEqual([{ role: "user", content: "hello there" }]);
  });

  it("answers a turn whose screen values do not fit, and sends no block", async () => {
    for (const bad of [
      { screen: "two words" },
      { time: "tomorrow" },
      { chat: "x" },
      { chat: [{ role: "robot", text: "x" }] },
    ]) {
      const t = setup(turn(text("hi")));
      const out = await t.run({ ...BODY, ...bad });
      expect(out.some((e) => e.type === "error")).toBe(false);
      expect(JSON.stringify(t.calls[0])).not.toContain("On screen now");
    }
  });

  it("removes a secret from a chat message with the scrub dep", async () => {
    const t = setup(turn(text("hi")), ON, {}, (s) => s.replaceAll("SECRET", "[redacted]"));
    await t.run({ ...BODY, chat: [{ role: "user", text: "my SECRET" }] });
    expect(JSON.stringify(t.calls[0])).not.toContain("SECRET");
    expect(JSON.stringify(t.calls[0])).toContain("person: my [redacted]");
  });

  it("leaves the system prompt alone", () => {
    const base = (buildTalkParams([], "en") as { system: string }).system;
    const withIt = (buildTalkParams([{ role: "user", content: "x" }], "en", undefined, undefined, null, null, undefined, null, "BLOCK") as { system: string }).system;
    expect(withIt).toBe(base);
  });
});
