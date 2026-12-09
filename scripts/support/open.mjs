#!/usr/bin/env node
// open.mjs — the "open" lane: one tool-less HTTP call to the free token pool, on open-weight models only.
//   runOpen(prompt, { stage, models, timeout, maxTokens })            (in-process)
//   echo "<prompt>" | node open.mjs --stage draft [--models a,b] [--max-tokens n]   (one JSON line out; lib.mjs runLane uses this)
// The request is a chat completion with `messages` and nothing else: no tools, no shell, no file access, so a prompt hidden in a
// message cannot act on this Mac. Callers send MASKED text only (mask.mjs). The key comes from the Keychain at call time and is
// never logged or written. Models are tried in order (engine.json -> jobs.$support.openModels) and the next one is tried on an error,
// a timeout, a 429 or an empty answer. A gemini/*, dva/*, claude or auto id is refused: those are not open weights.
// Usage (model, stage, ms, tokens; never text) is appended to <state>/open-usage.jsonl.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { supportCfg, stateDir } from "./lib.mjs";

export const poolUrl = () => (process.env.KUN_POOL_URL || "http://127.0.0.1:20128").replace(/\/+$/, "");
const NOT_OPEN = /^(gemini|dva|auto)(\/|$)|claude|fable|opus|sonnet|haiku|gemini/i;
export const isOpenModel = (id) => typeof id === "string" && id.length > 2 && !NOT_OPEN.test(id) && !/^(code|fast|vision|long|thrifty)$/.test(id);

// Test override KUN_POOL_KEY; otherwise the support key from the Keychain (OMNIROUTE_SUPPORT_KEY: its own capped share of the
// Cloudflare allowance, so a coding burst cannot starve support), falling back to the pool key (same item as kun-free.sh) until the
// support key is minted (node omni.mjs limits). Read on every call.
const keychainGet = (account) => {
  try { return execFileSync("security", ["find-generic-password", "-s", "org.databayt.kun.machine", "-a", account, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; }
};
export function poolKey() {
  const e = (process.env.KUN_POOL_KEY || "").trim();
  if (e) return e;
  return keychainGet("OMNIROUTE_SUPPORT_KEY") || keychainGet("OMNIROUTE_API_KEY");
}

const strip = (s) => String(s || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
function usage(row) {
  try { fs.mkdirSync(stateDir(), { recursive: true }); fs.appendFileSync(path.join(stateDir(), "open-usage.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...row }) + "\n"); } catch { /* usage is a courtesy */ }
}

// opts: { stage, models, timeout (per model, ms), deadline (whole call, ms), maxTokens, fetch, key, url }
export async function runOpen(prompt, opts = {}) {
  const stage = opts.stage || "adhoc";
  const list = (opts.models?.length ? opts.models : supportCfg().openModels || []).filter(Boolean);
  const models = list.filter(isOpenModel);
  if (!models.length) return { ok: false, lane: "open", error: list.length ? "no open-weight model in the list (gemini, claude and combo ids are refused)" : "no open models listed (engine.json jobs.$support.openModels)", tried: [] };
  const key = opts.key ?? poolKey();
  if (!key) return { ok: false, lane: "open", error: "no pool key (Keychain org.databayt.kun.machine / OMNIROUTE_SUPPORT_KEY or OMNIROUTE_API_KEY)", tried: [] };
  const f = opts.fetch || globalThis.fetch, url = (opts.url || poolUrl()) + "/v1/chat/completions";
  const per = opts.timeout || 45000, end = Date.now() + (opts.deadline || 240000);
  const tried = [];
  for (const model of models) {
    const left = end - Date.now();
    if (left < 2000) { tried.push({ model, status: "deadline" }); break; }
    const t0 = Date.now();
    let status = "error", text = "", tokens = null;
    try {
      const res = await f(url, {
        method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], max_tokens: opts.maxTokens || 1500, temperature: 0.2, stream: false }),
        signal: AbortSignal.timeout(Math.min(per, left)),
      });
      status = res.status;
      if (res.ok) {
        const j = await res.json().catch(() => null);
        text = strip(j?.choices?.[0]?.message?.content); // a reasoning-only answer (content null) is empty, never the answer
        tokens = j?.usage ? { prompt: j.usage.prompt_tokens ?? null, completion: j.usage.completion_tokens ?? null } : null;
        if (!text) status = "empty";
      }
    } catch (e) { status = e?.name === "TimeoutError" || e?.name === "AbortError" ? "timeout" : "error"; }
    const ms = Date.now() - t0, ok = !!text;
    usage({ model, stage, ms, ok, status, tokens });
    tried.push({ model, status, ms });
    if (ok) return { ok: true, lane: "open", model, text, ms, tried };
  }
  return { ok: false, lane: "open", error: "every open model failed (" + tried.map((x) => x.model.split("/").pop() + " " + x.status).join(", ") + ")", tried };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const a = process.argv.slice(2), val = (k) => { const i = a.indexOf("--" + k); return i >= 0 ? a[i + 1] : undefined; };
  const prompt = fs.readFileSync(0, "utf8");
  const total = Number(process.env.KUN_OPEN_TIMEOUT) || 240000;
  const r = await runOpen(prompt, { stage: val("stage"), models: val("models")?.split(",").filter(Boolean), maxTokens: Number(val("max-tokens")) || undefined, deadline: total });
  console.log(JSON.stringify(r));
  process.exitCode = r.ok ? 0 : 1;
}
