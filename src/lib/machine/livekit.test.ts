import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { guestKey, roomForUid, signToken, verifyGuestKey } from "./livekit";

const decode = (s: string): Record<string, unknown> =>
  JSON.parse(Buffer.from(s, "base64url").toString("utf8"));

describe("livekit token", () => {
  it("is an HS256 JWT with the participant grant only", async () => {
    const room = await roomForUid("event-uid-1");
    const jwt = await signToken({
      apiKey: "APIkey",
      apiSecret: "s3cret",
      identity: "abdout",
      name: "Abdout",
      room,
      ttlSeconds: 7200,
      now: 1_000_000,
    });
    const [h, p, sig] = jwt.split(".");
    expect(decode(h)).toEqual({ alg: "HS256", typ: "JWT" });
    const payload = decode(p) as { video: Record<string, unknown> };
    expect(payload).toMatchObject({
      iss: "APIkey",
      sub: "abdout",
      name: "Abdout",
      nbf: 999_990,
      exp: 1_007_200,
      jti: "abdout",
    });
    expect(payload.video).toEqual({
      room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    expect(sig).toBe(createHmac("sha256", "s3cret").update(`${h}.${p}`).digest("base64url"));
    expect(sig).not.toBe(createHmac("sha256", "other").update(`${h}.${p}`).digest("base64url"));
  });

  it("derives a stable room from the uid", async () => {
    const a = await roomForUid("x");
    expect(a).toMatch(/^machine-[0-9a-f]{24}$/);
    expect(await roomForUid("x")).toBe(a);
    expect(await roomForUid("y")).not.toBe(a);
  });
});

describe("guest key", () => {
  it("is stable, 22 url-safe chars, and differs per room and secret", async () => {
    const a = await roomForUid("a");
    const b = await roomForUid("b");
    const k = await guestKey("s3cret", a);
    expect(k).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await guestKey("s3cret", a)).toBe(k);
    expect(await guestKey("s3cret", b)).not.toBe(k);
    expect(await guestKey("other", a)).not.toBe(k);
  });

  it("verifies the real key and rejects tampered ones", async () => {
    const room = await roomForUid("a");
    const k = await guestKey("s3cret", room);
    expect(await verifyGuestKey("s3cret", room, k)).toBe(true);
    expect(await verifyGuestKey("s3cret", room, k.slice(0, 21) + (k.endsWith("A") ? "B" : "A"))).toBe(false);
    expect(await verifyGuestKey("s3cret", room, k.slice(0, 10))).toBe(false);
    expect(await verifyGuestKey("s3cret", room, "")).toBe(false);
    expect(await verifyGuestKey("s3cret", await roomForUid("b"), k)).toBe(false);
  });
});
