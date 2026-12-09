import { describe, expect, it, vi } from "vitest";
import { fetchMkanFeed, isMkanView, validFeed } from "./mkan-feed";

const ok = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const env = { MKAN_MACHINE_TOKEN: "a-long-shared-secret-1234" };

describe("mkan feed", () => {
  it("knows its three views only", () => {
    expect(["funnel", "viewings", "brokers"].every(isMkanView)).toBe(true);
    expect(isMkanView("../x")).toBe(false);
  });
  it("is closed without the token, and never calls mkan", async () => {
    const f = ok({ rows: [] });
    expect(await fetchMkanFeed("brokers", {}, f)).toEqual({ ok: false, status: 503, error: "mkan_not_configured" });
    expect(f).not.toHaveBeenCalled();
  });
  it("sends the bearer to mkan's machine route and passes the body on", async () => {
    const f = ok({ rows: [{ a: 1 }] });
    expect(await fetchMkanFeed("viewings", { ...env, MKAN_URL: "https://m.test/" }, f)).toEqual({ ok: true, body: { rows: [{ a: 1 }] } });
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://m.test/api/machine/viewings");
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${env.MKAN_MACHINE_TOKEN}`);
  });
  it("answers 502 for a refusal, a bad shape or a network failure", async () => {
    expect((await fetchMkanFeed("brokers", env, ok({ error: "x" }, 401))).ok).toBe(false);
    expect(await fetchMkanFeed("funnel", env, ok({ rows: [] }))).toMatchObject({ ok: false, error: "mkan_bad_answer" });
    expect(await fetchMkanFeed("brokers", env, vi.fn(async () => { throw new Error("down"); }) as unknown as typeof fetch)).toMatchObject({ status: 502, error: "mkan_unreachable" });
  });
  it("wants math on the funnel only", () => {
    expect(validFeed("funnel", { rows: [], math: "m" })).toBe(true);
    expect(validFeed("brokers", { rows: [] })).toBe(true);
    expect(validFeed("brokers", null)).toBe(false);
  });
});
