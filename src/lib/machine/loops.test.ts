import { describe, expect, it } from "vitest";
import { withDefaultChannels } from "@/lib/social-channels";
import {
  defaultConfig,
  enabledNetworks,
  isLoopId,
  mergeConfig,
  putLoopConfigSchema,
  validateConfig,
} from "./loops";

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

describe("defaultConfig", () => {
  it("social: core brands present, defaultChannels on, the rest off, numbers and models as agreed", () => {
    const c = defaultConfig("social");
    for (const b of ["hogwarts", "mkan", "kun", "databayt", "balqalam"]) expect(c.brands[b]).toBeDefined();
    expect(c.brands.mkan.networks.facebook.on).toBe(true);
    expect(c.brands.mkan.networks.instagram.on).toBe(true);
    expect(c.brands.mkan.networks.tiktok.on).toBe(false);
    expect(c.brands.kun.networks.facebook.on).toBe(true);
    expect(c.brands.kun.networks.instagram.on).toBe(false);
    expect(c.models).toEqual({ rewrite: "claude-haiku-5-5", digest: "claude-haiku-5-5" });
    expect(c.numbers).toMatchObject({ stockFloor: 21, dailyCap: 3, quietStart: "22:00", quietEnd: "07:00" });
  });
  it("outreach: whatsapp on, email off, three models", () => {
    const c = defaultConfig("outreach");
    expect(Object.keys(c.brands)).toEqual(["hogwarts", "mkan", "kun", "databayt"]);
    expect(c.brands.hogwarts.networks).toEqual({ whatsapp: { on: true }, email: { on: false } });
    expect(Object.keys(c.models).sort()).toEqual(["chat", "digest", "enrich"]);
    expect(c.numbers).toMatchObject({ stockFloor: 20, dailyCap: 10, quietStart: "20:00", quietEnd: "09:00" });
  });
  it("both defaults validate", () => {
    expect(validateConfig("social", defaultConfig("social")).ok).toBe(true);
    expect(validateConfig("outreach", defaultConfig("outreach")).ok).toBe(true);
  });
});

describe("validateConfig", () => {
  it("rejects out-of-bound numbers and bad times", () => {
    for (const patch of [
      { digestEvery: 0 },
      { digestEvery: 101 },
      { dailyCap: 501 },
      { dailyCap: -1 },
      { stockFloor: 1.5 },
      { quietStart: "24:00" },
      { cronTime: "8:00" },
    ]) {
      const c = clone(defaultConfig("social"));
      Object.assign(c.numbers, patch);
      expect(validateConfig("social", c).ok, JSON.stringify(patch)).toBe(false);
    }
  });
  it("accepts the bounds", () => {
    const c = clone(defaultConfig("social"));
    Object.assign(c.numbers, { digestEvery: 100, dailyCap: 500, quietStart: "00:00", quietEnd: "23:59" });
    expect(validateConfig("social", c).ok).toBe(true);
  });
  it("requires every step of the loop to keep a model, and rejects unknown keys", () => {
    const c = clone(defaultConfig("outreach"));
    delete c.models.enrich;
    expect(validateConfig("outreach", c)).toMatchObject({ ok: false });
    expect(validateConfig("social", { ...defaultConfig("social"), extra: 1 }).ok).toBe(false);
  });
  it("shareWith must name another network of the same brand", () => {
    const c = clone(defaultConfig("social"));
    c.brands.mkan.networks.instagram.shareWith = "facebook";
    expect(validateConfig("social", c).ok).toBe(true);
    c.brands.mkan.networks.instagram.shareWith = "instagram";
    expect(validateConfig("social", c).ok).toBe(false);
    c.brands.mkan.networks.instagram.shareWith = "nope";
    expect(validateConfig("social", c).ok).toBe(false);
  });
  it("rejects garbage", () => {
    expect(validateConfig("social", null).ok).toBe(false);
    expect(validateConfig("social", { brands: {}, models: {}, numbers: {} }).ok).toBe(false);
  });
});

describe("mergeConfig", () => {
  it("stored values win, missing brands, networks and numbers come from the defaults", () => {
    const m = mergeConfig("social", {
      brands: { mkan: { networks: { tiktok: { on: true } } } },
      numbers: { dailyCap: 7 },
    });
    expect(m.brands.mkan.networks.tiktok.on).toBe(true);
    expect(m.brands.mkan.networks.facebook.on).toBe(true);
    expect(m.brands.kun).toBeDefined();
    expect(m.numbers.dailyCap).toBe(7);
    expect(m.numbers.stockFloor).toBe(21);
    expect(m.models.rewrite).toBe("claude-haiku-5-5");
  });
  it("no row or junk yields the defaults", () => {
    expect(mergeConfig("outreach", null)).toEqual(defaultConfig("outreach"));
  });
});

describe("misc", () => {
  it("isLoopId", () => {
    expect(isLoopId("social") && isLoopId("outreach")).toBe(true);
    expect(isLoopId("x")).toBe(false);
  });
  it("PUT body needs baseVersion and config", () => {
    const config = defaultConfig("social");
    expect(putLoopConfigSchema.safeParse({ baseVersion: 0, config }).success).toBe(true);
    expect(putLoopConfigSchema.safeParse({ config }).success).toBe(false);
    expect(putLoopConfigSchema.safeParse({ baseVersion: -1, config }).success).toBe(false);
  });
  it("enabledNetworks feeds withDefaultChannels as an override", () => {
    const c = clone(defaultConfig("social"));
    c.brands.mkan.networks.instagram.on = false;
    c.brands.mkan.networks.linkedin.on = true;
    const on = enabledNetworks(c, "mkan")!;
    expect(withDefaultChannels("mkan", ["facebook"], ["https://c/a.jpg"], on)).toEqual(["facebook", "linkedin"]);
    expect(withDefaultChannels("mkan", ["facebook"], ["https://c/a.jpg"])).toEqual(["facebook", "instagram"]);
    expect(enabledNetworks(c, "nobody")).toBeNull();
  });
});
