import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, Record<string, unknown>>();
vi.mock("@/lib/db", () => ({
  db: {
    socialCredential: {
      findUnique: vi.fn(async ({ where }: any) => store.get(`${where.brand_channel.brand}:${where.brand_channel.channel}`) ?? null),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const k = `${where.brand_channel.brand}:${where.brand_channel.channel}`;
        store.set(k, { ...(store.get(k) ?? create), ...(store.has(k) ? update : create) });
      }),
      findMany: vi.fn(async () => []),
    },
  },
}));

import { freshAccessToken, getCredential, saveCredential, seal, unseal } from "@/lib/social-credentials";

const realFetch = globalThis.fetch;
beforeEach(() => {
  store.clear();
  process.env.SOCIAL_CREDENTIAL_KEY = "11".repeat(32);
  process.env.X_CLIENT_ID = "cid";
  process.env.X_CLIENT_SECRET = "sec";
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.SOCIAL_CREDENTIAL_KEY;
});

describe("social credentials", () => {
  it("seals with AES-GCM and refuses tampering", () => {
    const s = seal("secret");
    expect(s).not.toContain("secret");
    expect(unseal(s)).toBe("secret");
    expect(() => unseal(s.slice(0, -2) + "AA")).toThrow();
  });

  it("stores tokens sealed, never in the clear", async () => {
    await saveCredential({ brand: "mkan", channel: "x", accessToken: "the access token", refreshToken: "RT", accountId: "1" });
    const row = store.get("mkan:x")!;
    expect(String(row.accessToken)).not.toContain("the access token");
    expect((await getCredential("mkan", "x"))?.refreshToken).toBe("RT");
  });

  it("reports not-connected and missing key as states, not throws", async () => {
    expect(await freshAccessToken("mkan", "x")).toMatchObject({ ok: false, notConnected: true });
    await saveCredential({ brand: "mkan", channel: "x", accessToken: "AT", accountId: "1" });
    delete process.env.SOCIAL_CREDENTIAL_KEY;
    expect(await freshAccessToken("mkan", "x")).toMatchObject({ ok: false });
  });

  it("refreshes near expiry and SAVES the rotated refresh token", async () => {
    const now = Date.now();
    await saveCredential({
      brand: "mkan", channel: "x", accessToken: "OLD", refreshToken: "RT1",
      expiresAt: new Date(now + 60_000), accountId: "1", scopes: "tweet.write",
    });
    const spy = vi.fn(async () => new Response(JSON.stringify({ access_token: "NEW", refresh_token: "RT2", expires_in: 7200 }), { status: 200 }));
    globalThis.fetch = spy as unknown as typeof fetch;

    const t = await freshAccessToken("mkan", "x", now);
    expect(t).toMatchObject({ ok: true, accessToken: "NEW" });
    const sent = String((spy.mock.calls[0] as unknown[])[1] && ((spy.mock.calls[0] as any)[1].body as URLSearchParams).toString());
    expect(sent).toContain("refresh_token=RT1");
    const saved = await getCredential("mkan", "x");
    expect(saved?.refreshToken).toBe("RT2");
    expect(saved?.accessToken).toBe("NEW");
  });

  it("keeps the old refresh token when the platform issues none (Google)", async () => {
    const now = Date.now();
    process.env.YOUTUBE_CLIENT_ID = "i";
    process.env.YOUTUBE_CLIENT_SECRET = "s";
    await saveCredential({ brand: "mkan", channel: "youtube", accessToken: "OLD", refreshToken: "RT1", expiresAt: new Date(now - 1), accountId: "UC" });
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ access_token: "NEW", expires_in: 3600 }), { status: 200 })) as unknown as typeof fetch;
    await freshAccessToken("mkan", "youtube", now);
    expect((await getCredential("mkan", "youtube"))?.refreshToken).toBe("RT1");
  });
});
