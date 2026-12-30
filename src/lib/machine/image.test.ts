import { describe, expect, it } from "vitest";
import { IMAGE_PROMPT_MAX, IMAGE_REF_B64_MAX, IMAGE_REFS_MAX, imageRequestSchema } from "./contract";
import type { ImageRequest } from "./contract";
import type { FrontStore } from "./front";
import { IMAGE_DAILY_CALLS, IMAGE_LARGE, IMAGE_MODEL, IMAGE_URL, imageCapMicro, imageCostMicro, imageEstimateMicro, imageFailure, imageModel, runImage } from "./image";
import type { ImageDeps } from "./image";

const NOW = new Date("2026-12-26T10:00:00.000Z");
const MONTH = "img:2026-12";
const DAY = "imgday:2026-12-26:ali";
const PROMPT = "a secret lighthouse at dawn";
const PNG = "iVBORw0KGgoAAAANSUhEUg";
/** Two pictures to follow: only their first bytes say what they are. */
const REF_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==";
const REF_JPG = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8=";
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

function setup(
  answer: () => Response | Promise<Response> = () => ok(),
  env: Record<string, string | undefined> = ON,
  storeOver: Partial<FrontStore> = {},
  input: ImageRequest = { prompt: PROMPT },
) {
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
  return { calls, logs, rows, row, run: () => runImage(deps, "ali", input) };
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

  it("draws with Nano Banana when asked, whatever the env names, and the contract knows no third word", () => {
    expect(imageModel({ OPENROUTER_IMAGE_MODEL: "openai/other" }, "nano")).toBe("google/gemini-nano-banana-3");
    expect([imageModel({}), imageModel({}, "gpt")]).toEqual([IMAGE_MODEL, IMAGE_MODEL]);
    expect(imageRequestSchema.safeParse({ prompt: "a boat", model: "other" }).success).toBe(false);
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

describe("no ground, and pictures to follow", () => {
  const sent = (t: ReturnType<typeof setup>) => JSON.parse(t.calls[0].init.body as string);

  it("asks for no ground as a PNG, the format that can hold it", async () => {
    const t = setup(() => ok(), ON, {}, { prompt: PROMPT, background: "transparent" });
    const got = await t.run();
    expect(got).toMatchObject({ ok: true, transparent: true });
    expect(got).not.toHaveProperty("refs");
    expect(sent(t)).toMatchObject({ background: "transparent", output_format: "png" });
    expect(sent(t)).not.toHaveProperty("input_references");
    expect(month(t)).toBe(52_750);
  });

  it("asks for a large picture in pixels alone, and holds more for it", async () => {
    const t = setup(() => ok(), ON, {}, { prompt: PROMPT, ratio: "3:2", large: true });
    expect(await t.run()).toMatchObject({ ok: true, large: true });
    expect(sent(t)).toMatchObject({ size: "3072x2048" });
    expect(sent(t)).not.toHaveProperty("aspect_ratio");
    expect(month(t)).toBe(52_750);
    expect(imageEstimateMicro(PROMPT, 0, true)).toBeGreaterThan(imageEstimateMicro(PROMPT) * 2.5);
    for (const size of Object.values(IMAGE_LARGE)) for (const edge of size.split("x")) expect(Number(edge) % 16).toBe(0);
  });

  it("sends each reference as its own bytes, named by what they are", async () => {
    const t = setup(() => ok(), ON, {}, { prompt: PROMPT, refs: [REF_PNG, REF_JPG] });
    const got = await t.run();
    expect(got).toMatchObject({ ok: true, refs: 2 });
    expect(got).not.toHaveProperty("transparent");
    expect(sent(t).input_references).toEqual([
      { type: "image_url", image_url: { url: `data:image/png;base64,${REF_PNG}` } },
      { type: "image_url", image_url: { url: `data:image/jpeg;base64,${REF_JPG}` } },
    ]);
    expect(sent(t)).not.toHaveProperty("background");
    // the reply's cost is the whole call, references included
    expect(month(t)).toBe(52_750);
  });

  it("holds ten cents and the fee for each reference, and keeps it when no answer comes", async () => {
    expect(imageEstimateMicro(PROMPT, 0)).toBe(ESTIMATE);
    expect(imageEstimateMicro(PROMPT, 2) - ESTIMATE).toBe(211_000);
    const t = setup(() => Promise.reject(new DOMException("timed out", "TimeoutError")), ON, {}, { prompt: PROMPT, refs: [REF_PNG, REF_JPG] });
    expect(await t.run()).toEqual({ ok: false, error: "failed" });
    expect(month(t)).toBe(imageEstimateMicro(PROMPT, 2));
  });

  it("refuses a reference that is not a picture, before anything is held or sent", async () => {
    const t = setup(() => ok(), ON, {}, { prompt: PROMPT, refs: [REF_PNG, "QUJDRA=="] });
    expect(await t.run()).toEqual({ ok: false, error: "bad_request" });
    expect(t.calls).toHaveLength(0);
    expect(t.rows.size).toBe(0);
  });

  it("never logs a reference, only how many there were", async () => {
    const good = setup(() => ok(), ON, {}, { prompt: PROMPT, refs: [REF_PNG, REF_JPG] });
    await good.run();
    const badOne = setup(() => Response.json({ error: { message: "no" } }, { status: 500 }), ON, {}, { prompt: PROMPT, refs: [REF_PNG] });
    await badOne.run();
    const text = JSON.stringify([...good.logs, ...badOne.logs]);
    expect(text).not.toContain(REF_PNG.slice(0, 20));
    expect(text).not.toContain(REF_JPG.slice(0, 20));
    expect(good.logs.at(-1)).toMatchObject({ reason: "ok", refs: 2 });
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
    expect(imageCapMicro({})).toBe(25_000_000);
    expect(imageCapMicro({ IMAGE_CAP_USD: "500" })).toBe(25_000_000);
    expect(imageCapMicro({ IMAGE_CAP_USD: "5" })).toBe(5_000_000);
    expect(imageCapMicro({ IMAGE_CAP_USD: "0" })).toBe(0);
    expect(imageCapMicro({ IMAGE_CAP_USD: "nope" })).toBe(25_000_000);
  });

  it("refuses a month that cannot hold one more, and gives the day back", async () => {
    const t = setup();
    t.row(MONTH).micro = 25_000_000 - ESTIMATE + 1;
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

  it("takes a ground and references, and says no to a link, a crowd and a ground it does not know", () => {
    const good = (v: unknown) => imageRequestSchema.safeParse(v).success;
    expect(good({ prompt: "a", background: "transparent", refs: [REF_PNG, REF_JPG] })).toBe(true);
    expect(good({ prompt: "a", background: "opaque" })).toBe(false);
    expect(good({ prompt: "a", refs: [] })).toBe(false);
    expect(good({ prompt: "a", refs: ["https://example.com/a.png"] })).toBe(false);
    expect(good({ prompt: "a", refs: [`data:image/png;base64,${REF_PNG}`] })).toBe(false);
    expect(good({ prompt: "a", refs: Array.from({ length: IMAGE_REFS_MAX + 1 }, () => REF_PNG) })).toBe(false);
    expect(good({ prompt: "a", refs: ["A".repeat(IMAGE_REF_B64_MAX + 1)] })).toBe(false);
  });
});
