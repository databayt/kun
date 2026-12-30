import { describe, expect, it } from "vitest";
import { CLIPS, CLIP_DAILY_CALLS, clipBody, clipCapMicro, clipFile, clipFits, clipHoldMicro, clipState, clipTicket, readClipTicket, startClip } from "./clip";
import type { ClipDeps } from "./clip";
import { CLIP_MODELS, clipRequestSchema } from "./contract";
import type { ClipRequest } from "./contract";
import type { FrontStore } from "./front";

const NOW = new Date("2026-12-30T10:00:00.000Z");
const MONTH = "clip:2026-12";
const DAY = "clipday:2026-12-30:ali";
const KEY = "sk-or-test";
const PNG = "iVBORw0KGgoAAAANSUhEUg";
const JPG = "/9j/4AAQSkZJRgABAQAAAQABAAD/2w";
const ASK: ClipRequest = { prompt: "a paper boat on a quiet river", model: "wan", seconds: 5, ratio: "9:16" };
const HOLD = clipHoldMicro(ASK);

function setup(answers: (() => Response | Promise<Response>)[], over: { env?: Record<string, string>; store?: Partial<FrontStore> } = {}) {
  const rows = new Map<string, { micro: number; calls: number }>();
  const row = (k: string) => rows.get(k) ?? rows.set(k, { micro: 0, calls: 0 }).get(k)!;
  const store: FrontStore = {
    async reserveDay(k, limit) {
      if (row(k).calls >= limit) return false;
      row(k).calls++;
      return true;
    },
    async releaseDay(k) {
      row(k).calls = Math.max(0, row(k).calls - 1);
    },
    async reserveMonth(k, est, cap) {
      if (row(k).micro + est > cap) return false;
      row(k).micro += est;
      return true;
    },
    async adjustMonth(k, d) {
      row(k).micro = Math.max(0, row(k).micro + d);
    },
    async closeMonth() {},
    ...over.store,
  };
  const calls: { url: string; init: RequestInit }[] = [];
  const lines: Record<string, unknown>[] = [];
  const deps: ClipDeps = {
    env: over.env ?? { OPENROUTER_CLIP_API_KEY: ` ${KEY}\n` },
    fetch: async (url, init) => {
      calls.push({ url, init });
      return answers[Math.min(calls.length, answers.length) - 1]();
    },
    store,
    now: () => NOW,
    log: (l) => lines.push(l),
  };
  return { deps, calls, lines, row };
}
const accepted = () => Response.json({ id: "job/1", polling_url: "https://elsewhere.test/x", status: "pending" }, { status: 202 });
const status = (s: string, cost?: number) => () => Response.json({ id: "job/1", status: s, ...(cost === undefined ? {} : { usage: { cost } }) });
const AT = "https://openrouter.ai/api/v1/videos/job%2F1";
const TICKET = clipTicket(KEY, { job: "job/1", login: "ali", month: MONTH, hold: HOLD, at: AT });

describe("starting a clip", () => {
  it("holds the money, sends the shape, and answers a ticket", async () => {
    const t = setup([accepted]);
    const r = await startClip(t.deps, "ali", { ...ASK, first: PNG, last: JPG });
    expect(r).toMatchObject({ ok: true, model: "alibaba/wan-3.0", holdMicroUsd: HOLD });
    expect(t.row(MONTH).micro).toBe(HOLD);
    expect(t.row(DAY).calls).toBe(1);
    const body = JSON.parse(String(t.calls[0].init.body));
    expect(body).toMatchObject({ model: "alibaba/wan-3.0", duration: 5, aspect_ratio: "9:16", resolution: "720p", generate_audio: false, provider: { data_collection: "deny" } });
    expect(body.frame_images.map((f: { frame_type: string; image_url: { url: string } }) => [f.frame_type, f.image_url.url.slice(0, 15)])).toEqual([
      ["first_frame", "data:image/png;"],
      ["last_frame", "data:image/jpeg"],
    ]);
  });

  it("does nothing without a key, and never borrows the pictures' key", async () => {
    const t = setup([accepted], { env: { OPENROUTER_IMAGE_API_KEY: "sk-pictures" } });
    expect(await startClip(t.deps, "ali", ASK)).toEqual({ ok: false, error: "unavailable" });
    expect(t.calls).toHaveLength(0);
  });

  it("refuses what the model cannot make, and a frame that is no picture, before any money is held", async () => {
    for (const bad of [{ seconds: 1 }, { model: "seedance", seconds: 3 }, { model: "veo", seconds: 5 }, { model: "veo", seconds: 8, ratio: "1:1" }, { model: "hailuo", sound: true }, { model: "veo", seconds: 8, fine: true }, { last: PNG }, { first: "AAAA" }] as Partial<ClipRequest>[]) {
      const t = setup([accepted]);
      expect(await startClip(t.deps, "ali", { ...ASK, ...bad })).toEqual({ ok: false, error: "bad_request" });
      expect(t.calls).toHaveLength(0);
      expect(t.row(MONTH).micro).toBe(0);
    }
  });

  it("stops at the month and at the day, and gives the day back when the month said no", async () => {
    const full = setup([accepted], { env: { OPENROUTER_CLIP_API_KEY: KEY, CLIP_CAP_USD: "0.1" } });
    expect(await startClip(full.deps, "ali", ASK)).toEqual({ ok: false, error: "cap" });
    expect(full.row(DAY).calls).toBe(0);
    const busy = setup([accepted]);
    busy.row(DAY).calls = CLIP_DAILY_CALLS;
    expect(await startClip(busy.deps, "ali", ASK)).toEqual({ ok: false, error: "daily" });
    expect(busy.row(MONTH).micro).toBe(0);
    expect(full.calls.length + busy.calls.length).toBe(0);
  });

  it("gives everything back on a 4xx, which is not billed", async () => {
    const t = setup([() => Response.json({ error: { message: "content_policy" } }, { status: 403 })]);
    expect(await startClip(t.deps, "ali", ASK)).toEqual({ ok: false, error: "refused" });
    expect([t.row(MONTH).micro, t.row(DAY).calls]).toEqual([0, 0]);
  });

  it("tries a 5xx once more with the same key, and keeps the hold when that fails too", async () => {
    const down = () => new Response("", { status: 503 });
    const saved = setup([down, accepted]);
    expect((await startClip(saved.deps, "ali", ASK)).ok).toBe(true);
    const id = (i: number) => (saved.calls[i].init.headers as Record<string, string>)["idempotency-key"];
    expect(id(0)).toBeTruthy();
    expect(id(1)).toBe(id(0));
    const lost = setup([down]);
    expect(await startClip(lost.deps, "ali", ASK)).toEqual({ ok: false, error: "failed" });
    expect(lost.calls).toHaveLength(2);
    expect(lost.row(MONTH).micro).toBe(HOLD);
  });

  it("keeps the hold when the second try is told the first is still being taken in", async () => {
    const t = setup([() => new Response("", { status: 503 }), () => new Response("", { status: 409 })]);
    expect(await startClip(t.deps, "ali", ASK)).toEqual({ ok: false, error: "failed" });
    expect([t.row(MONTH).micro, t.row(DAY).calls]).toEqual([HOLD, 1]);
  });

  it("asks where the provider said, and sends the key to no other host", async () => {
    const at = async (polling_url: string) => {
      const t = setup([() => Response.json({ id: "job/1", polling_url }, { status: 202 }), status("in_progress")]);
      const r = await startClip(t.deps, "ali", ASK);
      await clipState(t.deps, "ali", (r as { ticket: string }).ticket);
      return t.calls[1].url;
    };
    expect(await at("https://eu.openrouter.ai/api/v1/videos/abc-1")).toBe("https://eu.openrouter.ai/api/v1/videos/abc-1");
    for (const other of ["https://openrouter.ai.evil.test/api/v1/videos/a", "http://openrouter.ai/api/v1/videos/a", "https://openrouter.ai/api/v1/videos/../keys"]) expect(await at(other)).toBe(AT);
  });

  it("logs neither the prompt nor what the provider said", async () => {
    const t = setup([() => Response.json({ error: { message: `no: ${ASK.prompt}` } }, { status: 400 })]);
    await startClip(t.deps, "ali", ASK);
    expect(JSON.stringify(t.lines)).not.toContain("paper boat");
  });
});

describe("following a clip", () => {
  it("replaces the hold by the real cost once, however many times it is asked", async () => {
    const t = setup([status("in_progress"), status("completed", 0.4)]);
    t.row(MONTH).micro = HOLD + 1_000;
    expect(await clipState(t.deps, "ali", TICKET)).toEqual({ ok: true, state: "running" });
    expect(t.row(MONTH).micro).toBe(HOLD + 1_000);
    const done = { ok: true, state: "done", costMicroUsd: 422_000 };
    expect(await Promise.all([clipState(t.deps, "ali", TICKET), clipState(t.deps, "ali", TICKET)])).toEqual([done, done]);
    expect(t.row(MONTH).micro).toBe(422_000 + 1_000);
    expect(t.calls[0].url).toBe("https://openrouter.ai/api/v1/videos/job%2F1");
  });

  it("gives the hold back when it failed, unless the provider names a price", async () => {
    const free = setup([status("failed")]);
    free.row(MONTH).micro = HOLD;
    expect(await clipState(free.deps, "ali", TICKET)).toEqual({ ok: true, state: "failed" });
    expect(free.row(MONTH).micro).toBe(0);
    const billed = setup([status("failed", 0.1)]);
    billed.row(MONTH).micro = HOLD;
    await clipState(billed.deps, "ali", TICKET);
    expect(billed.row(MONTH).micro).toBe(105_500);
  });

  it("keeps the hold when a finished clip does not say its price, and when the record cannot be written", async () => {
    const mute = setup([status("completed")]);
    mute.row(MONTH).micro = HOLD;
    expect(await clipState(mute.deps, "ali", TICKET)).toEqual({ ok: true, state: "done" });
    expect(mute.row(MONTH).micro).toBe(HOLD);
    const down = setup([status("completed", 0.1)], { store: { reserveDay: async () => Promise.reject(new Error("db")) } });
    down.row(MONTH).micro = HOLD;
    expect(await clipState(down.deps, "ali", TICKET)).toMatchObject({ ok: true, state: "done" });
    expect(down.row(MONTH).micro).toBe(HOLD);
  });

  it("does not take an unreachable provider for an end", async () => {
    const t = setup([() => new Response("", { status: 502 })]);
    t.row(MONTH).micro = HOLD;
    expect(await clipState(t.deps, "ali", TICKET)).toEqual({ ok: false, error: "failed" });
    expect(t.row(MONTH).micro).toBe(HOLD);
  });

  it("takes only our own ticket, and only from the person who started the clip", async () => {
    const t = setup([status("completed", 0.1)]);
    const forged = `${Buffer.from(JSON.stringify({ job: "job/2", login: "ali", month: MONTH, hold: 9e9 })).toString("base64url")}.${TICKET.split(".")[1]}`;
    for (const [who, ticket] of [["sam", TICKET], ["ali", forged], ["ali", ""], ["ali", "a.b.c"]]) {
      expect(await clipState(t.deps, who, ticket)).toEqual({ ok: false, error: "bad_request" });
      expect(await clipFile(t.deps, who, ticket)).toEqual({ ok: false, error: "bad_request" });
    }
    expect(t.calls).toHaveLength(0);
    expect(readClipTicket(KEY, TICKET, "ali")).toEqual({ job: "job/1", login: "ali", month: MONTH, hold: HOLD, at: AT });
  });

  it("hands the file over, and says when the provider has deleted it", async () => {
    const t = setup([() => new Response("mp4", { headers: { "content-length": "3" } })]);
    const file = (await clipFile(t.deps, "ali", TICKET)) as Response;
    expect(await file.text()).toBe("mp4");
    expect(file.headers.get("content-type")).toBe("video/mp4");
    expect(t.calls[0].url).toMatch(/job%2F1\/content\?index=0$/);
    expect(await clipFile(setup([() => new Response("", { status: 410 })]).deps, "ali", TICKET)).toEqual({ ok: false, error: "gone" });
  });
});

describe("the price list", () => {
  it("never lets the environment raise the cap", () => {
    expect(["500", "5", "0", "nope"].map((v) => clipCapMicro({ CLIP_CAP_USD: v }))).toEqual([25_000_000, 5_000_000, 0, 25_000_000]);
  });
  it("holds more than the list price and the card fee, and more for sound and for 1080p", () => {
    expect(HOLD).toBeGreaterThan(5 * 0.1 * 1.055 * 1e6);
    expect(clipHoldMicro({ ...ASK, fine: true })).toBeGreaterThan(HOLD);
    expect(clipHoldMicro({ ...ASK, model: "veo", seconds: 8, sound: true })).toBeGreaterThan(clipHoldMicro({ ...ASK, model: "veo", seconds: 8 }));
  });
  it("prices Seedance by its frame, as OpenRouter's own page does", () => {
    // openrouter.ai/bytedance/seedance-2.6, read 2026-12-30: "$0.2527/second at 720p".
    expect(CLIPS.seedance.silent).toBeCloseTo(0.2527, 4);
    expect([CLIPS.seedance.fine, CLIPS["seedance-flash"].silent, CLIPS["seedance-flash"].fine].map((n) => n?.toFixed(5))).toEqual(["0.62208", "0.10152", "0.20412"]);
  });
  it("is the one clip.mjs reads out before anything is ordered", async () => {
    const { PRICES } = (await import("../../../scripts/clip.mjs")) as { PRICES: Record<string, { silent: number; sound: number | null; fine: number | null }> };
    expect(Object.keys(PRICES).sort()).toEqual([...CLIP_MODELS].sort());
    for (const name of CLIP_MODELS) for (const k of ["silent", "sound", "fine"] as const) expect(PRICES[name][k]?.toFixed(5), `${name} ${k}`).toBe(CLIPS[name][k]?.toFixed(5));
  });
  it("can make at least one clip with every model it names", () => {
    for (const model of CLIP_MODELS) {
      const ask = clipRequestSchema.parse({ ...ASK, model, seconds: CLIPS[model].seconds[0] });
      expect(clipFits(ask)).toBe(true);
      expect("generate_audio" in (clipBody(ask) ?? {})).toBe(CLIPS[model].sound !== null);
    }
  });
});
