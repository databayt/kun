import { beforeEach, describe, expect, it, vi } from "vitest";

const { socialVariant, socialAd, meta } = vi.hoisted(() => ({
  socialVariant: { findUnique: vi.fn(), findFirst: vi.fn() },
  socialAd: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn() },
  meta: {
    launch: vi.fn(), setStatus: vi.fn(), setBudget: vi.fn(), remove: vi.fn(), readNumbers: vi.fn(),
    adsConfig: vi.fn(() => ({ ok: true, token: "t", account: "act_1" })),
    defaultCountries: vi.fn(() => ["SA"]),
    countryProblem: vi.fn(() => null),
  },
}));
vi.mock("@/lib/db", () => ({ db: { socialVariant, socialAd } }));
vi.mock("@/lib/meta-ads", () => meta);
vi.mock("@/lib/facebook", () => ({ getFacebookConfig: async () => ({ pageId: "pg", token: "pt" }) }));
import { adEligibleVariant, adMarks, adOpSchema, changeAd, launchPlanned } from "@/lib/social-ads";

const actor = { login: "abdout" };
beforeEach(() => {
  for (const m of [...Object.values(socialVariant), ...Object.values(socialAd), meta.launch, meta.setStatus, meta.setBudget, meta.remove]) m.mockReset();
});

describe("op validation", () => {
  const bad = (o: unknown) => {
    const r = adOpSchema.safeParse(o);
    return r.success ? null : r.error.issues[0]?.message;
  };
  it("bounds dollars and days", () => {
    expect(bad({ op: "add", variantId: "v", dollars: 51, days: 5 })).toMatch(/at most \$50/);
    expect(bad({ op: "add", variantId: "v", dollars: 10, days: 31 })).toMatch(/at most 30 days/);
    expect(bad({ op: "add", variantId: "v", dollars: 10, days: 0 })).toMatch(/at least 1 day/);
    expect(bad({ op: "add", variantId: "v", dollars: 1.5, days: 1 })).toMatch(/whole number/);
    expect(bad({ op: "add", variantId: "v", dollars: 4, days: 5 })).toMatch(/at least \$1 a day/);
    expect(bad({ op: "budget", id: "a", dollars: 4, days: 5 })).toMatch(/at least \$1 a day/);
    expect(bad({ op: "add", variantId: "v", dollars: 5, days: 5 })).toBeNull();
    expect(bad({ op: "nope" })).not.toBeNull();
  });
  it("changeAd answers a bad op without touching the db", async () => {
    const r = await changeAd({ op: "add", variantId: "v", dollars: 100, days: 5 }, actor);
    expect(r.ok).toBe(false);
    expect(socialVariant.findUnique).not.toHaveBeenCalled();
  });
});

describe("eligibility", () => {
  it("needs a Facebook video that is waiting or live", () => {
    const v = { channel: "facebook", status: "scheduled", mediaUrls: ["https://x/a.mp4"] };
    expect(adEligibleVariant(v)).toBe(true);
    expect(adEligibleVariant({ ...v, mediaUrls: ["https://x/a.png"] })).toBe(false);
    expect(adEligibleVariant({ ...v, channel: "instagram" })).toBe(false);
    expect(adEligibleVariant({ ...v, status: "failed" })).toBe(false);
  });
  it("adMarks never throws", async () => {
    socialAd.findMany.mockRejectedValueOnce(new Error("no table"));
    expect((await adMarks(["v"])).size).toBe(0);
  });
});

const fbVariant = (status: string, mediaUrls = ["https://x/a.mp4"], externalId: string | null = "123") => ({
  id: "fb1", channel: "facebook", text: "hello", status, mediaUrl: null, mediaUrls, externalId, piece: { brand: "hogwarts" },
});

describe("add", () => {
  beforeEach(() => {
    socialVariant.findUnique.mockResolvedValue({ id: "ig1", pieceId: "p1" });
  });
  it("plans an ad on a scheduled post and does not call Meta", async () => {
    socialVariant.findFirst.mockResolvedValue(fbVariant("scheduled", ["https://x/a.mp4"], null));
    socialAd.findUnique.mockResolvedValueOnce(null);
    socialAd.create.mockResolvedValue({ id: "ad1" });
    socialAd.findUnique.mockResolvedValueOnce(null); // oneRow → loadAd
    await changeAd({ op: "add", variantId: "ig1", dollars: 10, days: 5 }, actor);
    expect(socialAd.create.mock.calls[0][0].data).toMatchObject({ variantId: "fb1", budgetCents: 1000, days: 5, state: "planned", createdBy: "abdout" });
    expect(meta.launch).not.toHaveBeenCalled();
  });
  it("refuses a post without video", async () => {
    socialVariant.findFirst.mockResolvedValue(fbVariant("scheduled", ["https://x/a.png"]));
    const r = await changeAd({ op: "add", variantId: "ig1", dollars: 10, days: 5 }, actor);
    expect(r).toEqual({ ok: false, error: "Only video posts can carry an ad." });
  });
  it("refuses a second live ad", async () => {
    socialVariant.findFirst.mockResolvedValue(fbVariant("published"));
    socialAd.findUnique.mockResolvedValueOnce({ id: "x", state: "active" });
    const r = await changeAd({ op: "add", variantId: "ig1", dollars: 10, days: 5 }, actor);
    expect(r).toEqual({ ok: false, error: "This post already has an ad." });
    expect(meta.launch).not.toHaveBeenCalled();
  });
  it("launches at once for a published post and records the failure sentence", async () => {
    socialVariant.findFirst.mockResolvedValue(fbVariant("published"));
    socialAd.findUnique.mockResolvedValueOnce(null);
    socialAd.create.mockResolvedValue({ id: "ad1" });
    meta.launch.mockResolvedValue({ ok: false, error: "Meta says no." });
    const r = await changeAd({ op: "add", variantId: "ig1", dollars: 10, days: 5 }, actor);
    expect(r).toEqual({ ok: false, error: "Meta says no." });
    expect(meta.launch.mock.calls[0][0]).toMatchObject({ pageId: "pg", externalId: "123", budgetCents: 1000, days: 5 });
    expect(socialAd.update.mock.calls[0][0].data).toMatchObject({ state: "failed", error: "Meta says no." });
  });
});

describe("launchPlanned", () => {
  it("claims before launching, so a second run skips it", async () => {
    socialAd.findMany.mockResolvedValue([
      { id: "ad1", budgetCents: 500, days: 5, countries: ["SA"], variant: { id: "fb1", text: "t", externalId: "9", piece: { brand: "hogwarts" } } },
    ]);
    socialAd.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await launchPlanned()).toEqual({ launched: 0, failed: 0 });
    expect(meta.launch).not.toHaveBeenCalled();
  });
});

describe("live ops", () => {
  it("budget on a planned ad only updates the row", async () => {
    socialAd.findUnique.mockResolvedValue({
      id: "a", state: "planned", variantId: "fb1", budgetCents: 500, days: 5, countries: ["SA"], spentCents: 0,
      variant: { id: "fb1", text: "t", mediaUrl: null, mediaUrls: [], piece: { brand: "hogwarts" } },
    });
    const r = await changeAd({ op: "budget", id: "a", dollars: 20, days: 10 }, actor);
    expect(r.ok).toBe(true);
    expect(socialAd.update.mock.calls[0][0].data).toEqual({ budgetCents: 2000, days: 10 });
    expect(meta.setBudget).not.toHaveBeenCalled();
  });
  it("passes Meta's refusal sentence through on a live budget change", async () => {
    socialAd.findUnique.mockResolvedValue({ id: "a", state: "active", adSetId: "s1", startAt: new Date(), variant: {} });
    meta.setBudget.mockResolvedValue({ ok: false, error: "Budget is below spend." });
    expect(await changeAd({ op: "budget", id: "a", dollars: 5, days: 5 }, actor)).toEqual({ ok: false, error: "Budget is below spend." });
  });
  it("enable is refused for a planned ad", async () => {
    socialAd.findUnique.mockResolvedValue({ id: "a", state: "planned", adId: null, variant: {} });
    const r = await changeAd({ op: "enable", id: "a" }, actor);
    expect(r.ok).toBe(false);
  });
  it("remove on a live ad deletes the campaign and keeps the row as ended", async () => {
    socialAd.findUnique
      .mockResolvedValueOnce({ id: "a", state: "active", campaignId: "c1", variant: {} })
      .mockResolvedValueOnce(null);
    meta.remove.mockResolvedValue({ ok: true });
    await changeAd({ op: "remove", id: "a" }, actor);
    expect(meta.remove).toHaveBeenCalledWith("c1");
    expect(socialAd.update.mock.calls[0][0].data).toMatchObject({ state: "ended" });
    expect(socialAd.delete).not.toHaveBeenCalled();
  });
});
