import { describe, expect, it } from "vitest";
import {
  chatActionSchema,
  lineActionSchema,
  lineFromEnv,
  lineRest,
  LineError,
  maskPhone,
  normalizeChats,
  normalizeLine,
  normalizeMessages,
  normalizePair,
  pairSchema,
} from "./sales-line";

const ID = "123e4567-e89b-12d3-a456-426614174000";
const reply = (body: unknown, status = 200): typeof fetch =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("lineFromEnv", () => {
  it("trims the secret and leaves a missing one undefined", () => {
    expect(lineFromEnv({ SALES_LINE_SECRET: " s \n" }).key).toBe("s");
    expect(lineFromEnv({}).key).toBeUndefined();
  });
});

describe("lineRest", () => {
  it("sends the secret in x-sales-key to the default host and parses the answer", async () => {
    let seen: { url: string; headers: Record<string, string>; method?: string; body?: unknown } | null = null;
    const f = (async (url: string, init: RequestInit) => {
      seen = { url, headers: init.headers as Record<string, string>, method: init.method, body: init.body };
      return new Response(JSON.stringify({ paused: true }));
    }) as unknown as typeof fetch;
    expect(await lineRest({ key: "k" }, "POST", "line", { action: "pause" }, f)).toEqual({ paused: true });
    expect(seen!.url).toBe("https://balqalam.com/api/sales/line");
    expect(seen!.headers["x-sales-key"]).toBe("k");
    expect(seen!.body).toBe('{"action":"pause"}');
  });
  it("takes SALES_LINE_URL only over https", async () => {
    let url = "";
    const f = (async (u: string) => ((url = u), new Response("{}"))) as unknown as typeof fetch;
    await lineRest({ key: "k", base: "https://line.example.org/" }, "GET", "chats", undefined, f);
    expect(url).toBe("https://line.example.org/api/sales/chats");
    await lineRest({ key: "k", base: "http://evil.example" }, "GET", "chats", undefined, f);
    expect(url).toBe("https://balqalam.com/api/sales/chats");
  });
  it("maps no key, a network failure, a 404 and a refusal to their codes", async () => {
    const code = async (p: Promise<unknown>) => (await p.catch((e: LineError) => [e.code, e.status])) as unknown;
    expect(await code(lineRest({ key: undefined }, "GET", "line"))).toEqual(["line_not_configured", 503]);
    const down = (async () => {
      throw new Error("boom");
    }) as unknown as typeof fetch;
    expect(await code(lineRest({ key: "k" }, "GET", "line", undefined, down))).toEqual(["line_unreachable", 502]);
    expect(await code(lineRest({ key: "k" }, "GET", "chats/x", undefined, reply({}, 404)))).toEqual(["not_found", 404]);
    expect(await code(lineRest({ key: "k" }, "GET", "line", undefined, reply({}, 500)))).toEqual(["line_refused", 502]);
  });
});

describe("the asks", () => {
  it("accepts each line action with its own argument and nothing else", () => {
    expect(lineActionSchema.safeParse({ action: "pause" }).success).toBe(true);
    expect(lineActionSchema.safeParse({ action: "stopWave", wave: "w3" }).success).toBe(true);
    expect(lineActionSchema.safeParse({ action: "stopWave" }).success).toBe(false);
    expect(lineActionSchema.safeParse({ action: "stopWave", wave: "../x" }).success).toBe(false);
    expect(lineActionSchema.safeParse({ action: "setCap", cap: 40 }).success).toBe(true);
    expect(lineActionSchema.safeParse({ action: "setCap", cap: -1 }).success).toBe(false);
    expect(lineActionSchema.safeParse({ action: "setCap", cap: 1.5 }).success).toBe(false);
    expect(lineActionSchema.safeParse({ action: "setCap", cap: 501 }).success).toBe(false);
    expect(lineActionSchema.safeParse({ action: "delete" }).success).toBe(false);
  });
  it("takes a chat over or gives it back by a company id", () => {
    expect(chatActionSchema.safeParse({ companyId: ID, action: "takeover" }).success).toBe(true);
    expect(chatActionSchema.safeParse({ companyId: ID, action: "giveback" }).success).toBe(true);
    expect(chatActionSchema.safeParse({ companyId: "nope", action: "takeover" }).success).toBe(false);
    expect(chatActionSchema.safeParse({ companyId: ID, action: "send" }).success).toBe(false);
  });
});

describe("what comes back", () => {
  it("rebuilds the line field by field", () => {
    expect(normalizeLine({ paused: true, dailyCap: 40, quietStart: "22:00", quietEnd: "07:00", tz: "Africa/Khartoum", stoppedWaves: ["w1", "../x", 3], sentToday: 12.7, instance: "x", secret: "no" })).toEqual({
      paused: true,
      dailyCap: 40,
      quietStart: "22:00",
      quietEnd: "07:00",
      tz: "Africa/Khartoum",
      sentToday: 12,
      stoppedWaves: ["w1"],
    });
    expect(normalizeLine(null)).toEqual({ paused: false, dailyCap: 0, quietStart: "", quietEnd: "", tz: "", stoppedWaves: [], sentToday: 0 });
  });
  it("lists chats, dropping rows without a company id and masking a loose phone", () => {
    const rows = normalizeChats([
      { companyId: ID, phoneMasked: "+249•••••12", wave: "w1", stage: "WARM", mode: "human", lastAt: "2026-12-10T10:00:00Z", lastFrom: "in", optedOut: false, extra: 1 },
      { companyId: "bad", phoneMasked: "x" },
      { companyId: ID, phoneMasked: "249912345678", mode: "robot", optedOut: true },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ companyId: ID, phoneMasked: "+249•••••12", wave: "w1", stage: "warm", mode: "human", lastAt: "2026-12-10T10:00:00Z", lastFrom: "in", optedOut: false });
    expect(rows[1].phoneMasked).toBe("••••••••••78");
    expect(rows[1].mode).toBe("agent");
    expect(rows[1].optedOut).toBe(true);
    expect(normalizeChats({ nope: 1 })).toEqual([]);
    // The line answers a bare array, and a chat with no company yet (companyId null) is left out.
    expect(normalizeChats([{ companyId: null, mode: "agent" }])).toEqual([]);
  });
  it("reads the time from `at` as the line writes it", () => {
    expect(normalizeMessages([{ id: "x", direction: "in", text: "hi", by: "agent", status: "read", at: "2026-12-10T10:00:00Z", phoneMasked: "•12" }])).toEqual([
      { direction: "in", text: "hi", by: "agent", status: "read", createdAt: "2026-12-10T10:00:00Z" },
    ]);
  });
  it("keeps the last 200 messages and only their five fields", () => {
    const many = Array.from({ length: 230 }, (_, i) => ({ direction: "in", text: `m${i}`, by: "school", status: "read", createdAt: "t", phone: "249912345678" }));
    const out = normalizeMessages(many);
    expect(out).toHaveLength(200);
    expect(out[0].text).toBe("m30");
    expect(Object.keys(out[0])).toEqual(["direction", "text", "by", "status", "createdAt"]);
  });
  it("masks a run of seven digits and keeps the last two", () => {
    expect(maskPhone("+249 912345678")).toBe("+249 •••••••78");
    expect(maskPhone("+249•••12")).toBe("+249•••12");
  });
});

describe("pairing", () => {
  it("takes no number or international digits only", () => {
    expect(pairSchema.safeParse({}).success).toBe(true);
    expect(pairSchema.safeParse({ number: "250700000000" }).success).toBe(true);
    for (const number of ["+250700000000", "0700000000", "12345", "25070000000a"])
      expect(pairSchema.safeParse({ number }).success).toBe(false);
  });
  it("keeps only a known state, an 8-character code and an image QR", () => {
    expect(normalizePair({ state: "connecting", pairingCode: "abcd-1234", qrBase64: "data:image/png;base64,iVBO", instance: "x" })).toEqual({
      state: "connecting",
      code: "ABCD1234",
      qr: "data:image/png;base64,iVBO",
    });
    expect(normalizePair({ state: "weird", pairingCode: "2@long,payload", qrBase64: "https://x/y.png" })).toEqual({ state: "unknown", code: "", qr: "" });
    expect(normalizePair(null)).toEqual({ state: "unknown", code: "", qr: "" });
  });
});
