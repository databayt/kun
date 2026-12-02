// LiveKit access tokens signed by hand (HS256 JWT over WebCrypto): livekit-server-sdk would
// eat the Worker bundle's size budget, and a token is only a signed JSON blob.

const b64url = (bytes: Uint8Array): string => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const enc = new TextEncoder();
// Not imported from ./auth: that pulls the database client (server-only) into the unit test.
const sha256Hex = async (v: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(v)))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
const part = (o: unknown): string => b64url(enc.encode(JSON.stringify(o)));

/** The room of one calendar event: derived from its uid, so a client never names a room. */
export async function roomForUid(uid: string): Promise<string> {
  return "machine-" + (await sha256Hex(uid)).slice(0, 24);
}

export interface SignTokenInput {
  apiKey: string;
  apiSecret: string;
  identity: string;
  name: string;
  room: string;
  ttlSeconds: number;
  /** unix seconds; defaults to now (tests pin it) */
  now?: number;
}

/** A participant token: join, publish and subscribe in one room — no admin, create or record grants. */
export async function signToken(i: SignTokenInput): Promise<string> {
  const now = i.now ?? Math.floor(Date.now() / 1000);
  const header = part({ alg: "HS256", typ: "JWT" });
  const payload = part({
    iss: i.apiKey,
    sub: i.identity,
    name: i.name,
    nbf: now - 10,
    exp: now + i.ttlSeconds,
    jti: i.identity,
    video: {
      room: i.room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    },
  });
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(i.apiSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64url(new Uint8Array(sig))}`;
}

/**
 * The guest key of one room: HMAC-SHA256(secret, "guest:" + room), base64url, first 22 chars. It rides in
 * the invite link (`?k=`); only someone holding the link can ask for a guest ticket to that room.
 */
export async function guestKey(secret: string, room: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode("guest:" + room));
  return b64url(new Uint8Array(sig)).slice(0, 22);
}

/** Constant-time check of a presented key against the real one. */
export async function verifyGuestKey(secret: string, room: string, k: string): Promise<boolean> {
  const want = enc.encode(await guestKey(secret, room));
  const got = enc.encode(k);
  let diff = want.length ^ got.length;
  for (let i = 0; i < want.length; i++) diff |= want[i] ^ (got[i] ?? 0);
  return diff === 0;
}
