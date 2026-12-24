import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { countryProblem, launch, readNumbers, resolveStoryId, setBudget, SUDAN_REFUSED } from "@/lib/meta-ads";

const calls: { url: string; body: URLSearchParams | null; method: string }[] = [];
let script: (url: string, method: string) => { status?: number; json: unknown };

beforeEach(() => {
  calls.length = 0;
  process.env.META_ADS_TOKEN = " tok\n";
  process.env.META_AD_ACCOUNT_ID = "1061546010306478\n";
  delete process.env.META_ADS_COUNTRIES;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body instanceof URLSearchParams ? init.body : null });
      const r = script(url, method);
      return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const happy = (url: string) => {
  if (url.includes("/campaigns")) return { json: { id: "c1" } };
  if (url.includes("/adsets")) return { json: { id: "s1" } };
  if (url.includes("/adcreatives")) return { json: { id: "cr1" } };
  if (url.includes("/ads")) return { json: { id: "a1" } };
  if (url.includes("fields=post_id")) return { json: { post_id: "122129014623422811" } };
  return { json: { success: true } };
};

describe("launch", () => {
  it("sends unix seconds, the proven recipe, and resolves a video id", async () => {
    script = happy;
    const r = await launch({
      pageId: "1218016808068580",
      externalId: "1045296998606373",
      name: "n",
      budgetCents: 1000,
      days: 5,
      countries: ["SA"],
      startUnix: 1_800_000_000,
    });
    expect(r.ok).toBe(true);
    const adset = calls.find((c) => c.url.includes("/adsets"))!.body!;
    expect(adset.get("start_time")).toBe("1800000000");
    expect(adset.get("end_time")).toBe(String(1_800_000_000 + 5 * 86400));
    expect(adset.get("lifetime_budget")).toBe("1000");
    expect(adset.get("optimization_goal")).toBe("THRUPLAY");
    expect(adset.get("destination_type")).toBe("ON_VIDEO");
    expect(JSON.parse(adset.get("targeting")!).geo_locations.countries).toEqual(["SA"]);
    expect(JSON.parse(adset.get("targeting")!).publisher_platforms).toEqual(["facebook", "instagram"]);
    const creative = calls.find((c) => c.url.includes("/adcreatives"))!.body!;
    expect(creative.get("object_story_id")).toBe("1218016808068580_122129014623422811");
    expect(creative.has("call_to_action")).toBe(false);
    const camp = calls.find((c) => c.url.includes("/campaigns"))!;
    expect(camp.url).toContain("/act_1061546010306478/campaigns");
    expect(camp.body!.get("access_token")).toBe("tok");
    expect(camp.body!.get("objective")).toBe("OUTCOME_ENGAGEMENT");
    if (r.ok) expect(r.adId).toBe("a1");
  });

  it("uses an id that already has an underscore as is", async () => {
    script = happy;
    const r = await resolveStoryId("1218_999", "1218", ["tok"]);
    expect(r).toEqual({ ok: true, storyId: "1218_999", postId: "999" });
    expect(calls).toHaveLength(0);
  });

  it("refuses Sudan before any call", async () => {
    script = happy;
    const r = await launch({ pageId: "p", externalId: "1_2", name: "n", budgetCents: 500, days: 5, countries: ["sd"] });
    expect(r).toEqual({ ok: false, error: SUDAN_REFUSED });
    expect(countryProblem(["SA", "SD"])).toBe(SUDAN_REFUSED);
    expect(calls).toHaveLength(0);
  });

  it("returns Meta's own sentence and removes the campaign it made", async () => {
    script = (url) =>
      url.includes("/adsets")
        ? { status: 400, json: { error: { message: "generic", error_user_msg: "The end date is in the past." } } }
        : happy(url);
    const r = await launch({ pageId: "p", externalId: "1_2", name: "n", budgetCents: 500, days: 5, countries: ["SA"] });
    expect(r).toEqual({ ok: false, error: "The end date is in the past." });
    const del = calls[calls.length - 1];
    expect(del.url).toContain("/c1");
    expect(del.body!.get("status")).toBe("DELETED");
  });

  it("never throws when the token is missing or the network fails", async () => {
    delete process.env.META_ADS_TOKEN;
    expect(await launch({ pageId: "p", externalId: "1_2", name: "n", budgetCents: 500, days: 5, countries: ["SA"] })).toEqual({
      ok: false,
      error: "Ads are not connected (META_ADS_TOKEN).",
    });
    process.env.META_ADS_TOKEN = "tok";
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("boom"); }));
    expect(await setBudget("s1", 500, new Date())).toEqual({ ok: false, error: "boom" });
  });
});

describe("readNumbers", () => {
  it("reads spend in cents and sums thruplays", async () => {
    script = () => ({
      json: { data: [{ spend: "1.25", reach: "100", impressions: "150", video_thruplay_watched_actions: [{ action_type: "video_view", value: "30" }] }] },
    });
    expect(await readNumbers("a1")).toEqual({ ok: true, spentCents: 125, reach: 100, impressions: 150, plays: 30 });
  });
  it("treats no insights row as zeros", async () => {
    script = () => ({ json: { data: [] } });
    expect(await readNumbers("a1")).toMatchObject({ ok: true, spentCents: 0, plays: 0 });
  });
});
