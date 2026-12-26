import { describe, expect, it } from "vitest";
import { IMAGE_PROMPT_MAX, imageRequestSchema } from "./contract";
import type { FrontStore } from "./front";
import { IMAGE_DAILY_CALLS, IMAGE_MODEL, IMAGE_URL, imageCapMicro, imageCostMicro, imageEstimateMicro, imageFailure, runImage } from "./image";
import type { ImageDeps } from "./image";

const NOW = new Date("2026-12-26T10:00:00.000Z");
const MONTH = "img:2026-12";
const DAY = "imgday:2026-12-26:ali";
const PROMPT = "a secret lighthouse at dawn";
const PNG = "iVBORw0KGgoAAAANSUhEUg";
const ON = { OPENROUTER_IMAGE_API_KEY: "  sk-or-test \n" };
const ESTIMATE = imageEstimateMicro(PROMPT);

/** In-memory twin of the database store: same rules, no database. */
function fakeStore(over: Partial<FrontStore> = {}) {
  const rows = new Map<string, { micro: number; calls: number; closed: boolean }>();
  const row = (k: string) => rows.get(k) ?? rows.set(k, { micro: 0, calls: 0, closed: false }).get(k)!;
  const store: FrontStore = {
    async reserveDay(k, limit) {
      const r = row(k);
      if (r.calls >= limit) return false;
      r.calls++;
      return true;
    },
    async releaseDay(k) {
      const r = row(k);
      r.calls = Math.max(0, r.calls - 1);
    },
    async reserveMonth(k, est, cap) {
      const r = row(k);
      if (r.closed || r.micro + est > cap) return false;
      r.micro += est;
      return true;
    },
    async adjustMonth(k, d) {
      const r = row(k);
      r.micro = Math.max(0, r.micro + d);
    },
    async closeMonth(k) {
      row(k).closed = true;
    },
    ...over,
  };
  return { store, rows, row };
}

const ok = (body: unknown = { data: [{ b64_json: PNG, media_type: "image/png" }], usage: { cost: 0.05 } }) => Response.json(body);

function setup(answer: () => Response | Promise<Response> = () => ok(), env: Record<string, string | undefined> = ON, storeOver: Partial<FrontStore> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const logs: Record<string, unknown>[] = [];
  const { store, rows, row } = fakeStore(storeOver);
  const deps: ImageDeps = {
    env,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return answer();
    },
    store,
    now: () => NOW,
    log: (l) => logs.push(l),
  };
  return { calls, logs, rows, row, run: () => runImage(deps, "ali", { prompt: PROMPT }) };
}
const month = (t: ReturnType<typeof setup>) => t.rows.get(MONTH)?.micro ?? 0;
const day = (t: ReturnType<typeof setup>) => t.rows.get(DAY)?.calls ?? 0;

describe("a picture", () => {
  it("comes back with the cost, fee included, and settles the month to it", async () => {
    const t = setup();
    expect(await t.run()).toEqual({ ok: true, b64: PNG, mediaType: "image/png", model: IMAGE_MODEL, costMicroUsd: 52_750 });
    expect(month(t)).toBe(52_750);
    expect(day(t)).toBe(1);
    expect(t.calls[0].url).toBe(IMAGE_URL);
    expect((t.calls[0].init.headers as Record<string, string>).authorization).toBe("Bearer sk-or-test");
    expect(JSON.parse(t.calls[0].init.body as string)).toEqual({
      model: IMAGE_MODEL,
      prompt: PROMPT,
      n: 1,
      aspect_ratio: "1:1",
      quality: "high",
      response_format: "b64_json",
      provider: { data_collection: "deny" },
    });
  });

  it("takes another model from the env, without OpenAI's quality word", async () => {
    const t = setup(() => ok(), { ...ON, OPENROUTER_IMAGE_MODEL: " google/x " });
    expect(await t.run()).toMatchObject({ model: "google/x" });
    expect(JSON.parse(t.calls[0].init.body as string)).not.toHaveProperty("quality");
  });

  it("never logs the prompt, the picture or the provider's message", async () => {
    const good = setup();
    await good.run();
    const badOne = setup(() => Response.json({ error: { message: `flagged: ${PROMPT}` } }, { status: 500 }));
    await badOne.run();
    const text = JSON.stringify([...good.logs, ...badOne.logs]);
    expect(text).not.toContain(PROMPT);
    expect(text).not.toContain(PNG);
  });
});

describe("the limits", () => {
  it("is unavailable without its own key, and touches nothing", async () => {
    const t = setup(() => ok(), { OPENROUTER_API_KEY: "sk-other", OPENROUTER_IMAGE_API_KEY: "  " });
    expect(await t.run()).toEqual({ ok: false, error: "unavailable" });
    expect(t.calls).toHaveLength(0);
    expect(t.rows.size).toBe(0);
  });

  it("may lower the cap, never raise it", () => {
    expect(imageCapMicro({})).toBe(20_000_000);
    expect(imageCapMicro({ IMAGE_CAP_USD: "500" })).toBe(20_000_000);
    expect(imageCapMicro({ IMAGE_CAP_USD: "5" })).toBe(5_000_000);
    expect(imageCapMicro({ IMAGE_CAP_USD: "0" })).toBe(0);
    expect(imageCapMicro({ IMAGE_CAP_USD: "nope" })).toBe(20_000_000);
  });

  it("refuses a month that cannot hold one more, and gives the day back", async () => {
    const t = setup();
    t.row(MONTH).micro = 20_000_000 - ESTIMATE + 1;
    expect(await t.run()).toEqual({ ok: false, error: "cap" });
    expect(t.calls).toHaveLength(0);
    expect(day(t)).toBe(0);
  });

  it("stops a login at the daily limit", async () => {
    const t = setup();
    t.row(DAY).calls = IMAGE_DAILY_CALLS;
    expect(await t.run()).toEqual({ ok: false, error: "daily" });
    expect(t.calls).toHaveLength(0);
    expect(month(t)).toBe(0);
  });

  it("makes no call when the ledger is down", async () => {
    const down = async () => {
      throw new Error("db");
    };
    for (const over of [{ reserveDay: down }, { reserveMonth: down }]) {
      const t = setup(() => ok(), ON, over);
      expect(await t.run()).toEqual({ ok: false, error: "unavailable" });
      expect(t.calls).toHaveLength(0);
      expect(day(t)).toBe(0);
    }
  });
});

describe("what is given back", () => {
  it("everything, when the provider answers with an error", async () => {
    const t = setup(() => Response.json({ error: { message: "no" } }, { status: 502 }));
    expect(await t.run()).toEqual({ ok: false, error: "failed" });
    expect(month(t)).toBe(0);
    expect(day(t)).toBe(0);
  });

  it("nothing, on a timeout or a reply we cannot read", async () => {
    for (const answer of [
      () => Promise.reject(new DOMException("timed out", "TimeoutError")),
      () => new Response("<html>", { status: 200 }),
      () => ok({ data: [] }),
      () => ok(null),
      () => ok({ data: [{ b64_json: "R0lGOD", media_type: "image/gif" }] }),
    ]) {
      const t = setup(answer);
      expect(await t.run()).toEqual({ ok: false, error: "failed" });
      expect(month(t)).toBe(ESTIMATE);
      expect(day(t)).toBe(1);
    }
  });

  it("settles to the real cost even when there is no picture", async () => {
    const t = setup(() => ok({ data: [], usage: { cost: 0.01 } }));
    await t.run();
    expect(month(t)).toBe(10_550);
  });

  it("keeps the estimate when the reply has no cost", async () => {
    const t = setup(() => ok({ data: [{ b64_json: "/9j/4AAQ" }] }));
    expect(await t.run()).toMatchObject({ ok: true, mediaType: "image/jpeg", costMicroUsd: ESTIMATE });
    expect(month(t)).toBe(ESTIMATE);
  });
});

describe("the words", () => {
  it("names each failure", () => {
    const e = (metadata: object, message = "x") => ({ error: { message, metadata } });
    expect(imageFailure(403, e({ reasons: ["violence"], flagged_input: "…" }))).toBe("refused");
    expect(imageFailure(403, e({ error_type: "content_policy_violation" }))).toBe("refused");
    expect(imageFailure(400, e({ provider_code: "moderation_blocked" }))).toBe("refused");
    expect(imageFailure(400, e({}, "Rejected by the safety system"))).toBe("refused");
    expect(imageFailure(400, e({ error_type: "invalid_request" }))).toBe("failed");
    expect(imageFailure(403, e({ limit_source: "openrouter_key_limit" }))).toBe("cap");
    expect(imageFailure(402, e({ limit_source: "openrouter_credits" }))).toBe("unavailable");
    expect(imageFailure(402, e({ limit_source: "openrouter_in_flight_budget" }))).toBe("failed");
    expect(imageFailure(401, null)).toBe("unavailable");
    expect(imageFailure(502, null)).toBe("failed");
  });

  it("counts the fee, rounded up", () => {
    expect(imageCostMicro(0.05)).toBe(52_750);
    expect(imageCostMicro(undefined)).toBeNull();
    expect(imageCostMicro(-1)).toBeNull();
  });

  it("holds the body to the contract", () => {
    const good = (v: unknown) => imageRequestSchema.safeParse(v).success;
    expect(good({ prompt: "a" })).toBe(true);
    expect(good({ prompt: "a", ratio: "21:9" })).toBe(true);
    expect(good({ prompt: "   " })).toBe(false);
    expect(good({ prompt: "a".repeat(IMAGE_PROMPT_MAX + 1) })).toBe(false);
    expect(good({ prompt: "a", ratio: "5:4" })).toBe(false);
  });
});
