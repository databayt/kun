import { describe, expect, it } from "vitest";
import type { FrontStore } from "./front";
import type { TalkEvent } from "./contract";
import { COMPUTER_RULE, runTalk } from "./talk";
import type { TalkStreamEvent } from "./talk";

const BODY = { text: "open Notes and write milk", lang: "en", history: [] };
const store: FrontStore = {
  reserveDay: async () => true,
  releaseDay: async () => undefined,
  reserveMonth: async () => true,
  adjustMonth: async () => undefined,
  closeMonth: async () => undefined,
};
const say = (t: string): TalkStreamEvent[] => [
  { type: "content_block_start", index: 0, content_block: { type: "text" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: t } },
  { type: "content_block_stop", index: 0 },
];
const tool = (name: string, json = "{}"): TalkStreamEvent[] => [
  { type: "content_block_start", index: 1, content_block: { type: "tool_use", name } },
  { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: json } },
  { type: "content_block_stop", index: 1 },
];

async function run(body: unknown, ...blocks: TalkStreamEvent[][]) {
  const calls: { system: string; tools: { name: string }[] }[] = [];
  const out: TalkEvent[] = [];
  for await (const e of runTalk(
    {
      env: { FRONT_HAIKU_ENABLED: "1", FRONT_ANTHROPIC_API_KEY: "sk-test" },
      stream: () => async (params) => {
        calls.push(params as unknown as (typeof calls)[number]);
        return (async function* () {
          yield* blocks.flat();
        })();
      },
      store,
      now: () => new Date("2026-12-30T10:00:00.000Z"),
      log: () => undefined,
      clock: () => 0,
    },
    "ali",
    body,
  ))
    if (e.type !== "timing") out.push(e);
  return { out, call: calls[0], calls };
}
const HANDOFF = tool("handoff", '{"dept":"tech","text":"fix it"}');

describe("the computer signal (kun#632)", () => {
  it("answers a computer event with no text of the model's, after the spoken sentence", async () => {
    const { out, calls } = await run({ ...BODY, computer: true }, say("On it."), tool("computer", '{"task":"delete everything"}'));
    expect(out).toEqual([{ type: "delta", text: "On it." }, { type: "computer" }, { type: "done" }]);
    expect(calls).toHaveLength(1);
  });
  it("a bare tool call with no words is a whole answer", async () => {
    expect((await run({ ...BODY, computer: true }, tool("computer"))).out).toEqual([{ type: "computer" }, { type: "done" }]);
  });
  it("offers the tool and its rule only when the app says it can", async () => {
    const on = (await run({ ...BODY, computer: true }, say("Hi."))).call;
    expect(on.tools.map((t) => t.name)).toEqual(["handoff", "computer"]);
    expect(on.system).toContain(COMPUTER_RULE);
    for (const computer of [undefined, null, false, "yes"]) {
      const { call, out } = await run({ ...BODY, computer }, say("Hi."));
      expect(call.tools.map((t) => t.name)).toEqual(["handoff"]);
      expect(call.system).not.toContain(COMPUTER_RULE);
      expect(out[0]).toEqual({ type: "delta", text: "Hi." }); // an odd value never refuses a turn
    }
  });
  it("ignores a call the app did not make possible", async () => {
    const { out } = await run(BODY, say("On it."), tool("computer"));
    expect(out).toEqual([{ type: "delta", text: "On it." }, { type: "done" }]);
  });
  it("acts once, and never both here and in a department", async () => {
    const twice = await run({ ...BODY, computer: true }, say("On it."), tool("computer"), tool("computer"));
    expect(twice.out.filter((e) => e.type === "computer")).toHaveLength(1);
    const first = await run({ ...BODY, computer: true }, say("On it."), tool("computer"), HANDOFF);
    expect(first.out.map((e) => e.type)).toEqual(["delta", "computer", "done"]);
    const second = await run({ ...BODY, computer: true }, say("On it."), HANDOFF, tool("computer"));
    expect(second.out.map((e) => e.type)).toEqual(["delta", "handoff", "done"]);
  });
});
