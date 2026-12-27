import type Anthropic from "@anthropic-ai/sdk";
import type { Spent } from "./claude";
import { CHAT_MAX_TOKENS, CHAT_MODEL } from "./claude";

/** Model calls that may use tools; the one after them must answer. */
export const MAX_TOOL_ROUNDS = 4;

export interface LoopDeps {
  /** One capped model call. */
  call: (params: Record<string, unknown>, timeout: number) => Promise<Spent>;
  system: string;
  tools: Anthropic.Tool[];
  /** History plus the new message, oldest first. */
  messages: Anthropic.MessageParam[];
  /** A throw becomes an error result the model can read. */
  exec: (name: string, input: unknown) => Promise<unknown>;
  onStep: (name: string, state: "running" | "done" | "failed", ms: number) => void;
  deadline: number;
}

export type LoopResult = { ok: true; text: string } | { ok: false; why: string };

/** The bounded tool loop. Does no I/O of its own, so a test can script the model. */
export async function converse(deps: LoopDeps): Promise<LoopResult> {
  const messages = [...deps.messages];
  for (let round = 0; ; round++) {
    const left = deps.deadline - Date.now();
    if (left < 1_500) return { ok: false, why: "deadline" };
    const useTools = round < MAX_TOOL_ROUNDS;
    const res = await deps.call(
      {
        model: CHAT_MODEL,
        max_tokens: CHAT_MAX_TOKENS,
        system: [{ type: "text", text: deps.system, cache_control: { type: "ephemeral" } }],
        tools: deps.tools,
        ...(useTools ? {} : { tool_choice: { type: "none" } }),
        messages,
        // As in front.ts: no sampling settings (Haiku 5.5 answers them with a 400) and thinking left unset.
        output_config: { effort: "low" },
      },
      left,
    );
    if (!res.ok) return res;
    const { content, stop_reason } = res.message;

    if (stop_reason === "tool_use" && useTools) {
      const uses = content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
      messages.push({ role: "assistant", content });
      messages.push({
        role: "user",
        content: await Promise.all(
          uses.map(async (u): Promise<Anthropic.ToolResultBlockParam> => {
            const t0 = Date.now();
            deps.onStep(u.name, "running", 0);
            try {
              const out = await deps.exec(u.name, u.input);
              deps.onStep(u.name, "done", Date.now() - t0);
              return { type: "tool_result", tool_use_id: u.id, content: JSON.stringify(out) };
            } catch (err) {
              console.warn(`[chatbot] tool ${u.name} failed`, err);
              deps.onStep(u.name, "failed", Date.now() - t0);
              return { type: "tool_result", tool_use_id: u.id, content: "The tool failed.", is_error: true };
            }
          }),
        ),
      });
      continue;
    }

    if (stop_reason !== "end_turn") return { ok: false, why: stop_reason ?? "no_stop" };
    // The last text block is the answer; thinking blocks and asides come before it.
    const text = content.filter((b): b is Anthropic.TextBlock => b.type === "text").at(-1)?.text.trim();
    return text ? { ok: true, text } : { ok: false, why: "empty" };
  }
}
