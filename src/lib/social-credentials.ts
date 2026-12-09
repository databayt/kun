// Per-brand OAuth credentials for the direct publishing lanes.
//
// Tokens are sealed with AES-256-GCM before they touch the database. The key is
// SOCIAL_CREDENTIAL_KEY: 32 bytes as 64 hex chars or base64. (kun had no
// reusable encrypt helper — only HMAC signing — so this file owns the seal.)
//
// `db` is imported lazily inside each call: nothing here touches Prisma (or the
// server-only db module) at import time, so deliverPost stays importable anywhere.
//
// Every read that a publisher makes goes through `lane()`, which NEVER throws:
// a missing key, an unmigrated table, a lapsed refresh token all come back as a
// reported `{ ok:false, error }` so an unconnected brand is a state, not a crash.

import crypto from "node:crypto";
import {
  isOAuthChannel,
  refreshTokens,
  type OAuthChannel,
} from "@/lib/social-oauth";

const PREFIX = "v1";

function key(): Buffer {
  const raw = (process.env.SOCIAL_CREDENTIAL_KEY ?? "").trim();
  if (!raw) throw new Error("SOCIAL_CREDENTIAL_KEY not set");
  const buf = /^[0-9a-f]{64}$/i.test(raw)
    ? Buffer.from(raw, "hex")
    : Buffer.from(raw, "base64");
  if (buf.length !== 32) {
    throw new Error("SOCIAL_CREDENTIAL_KEY must be 32 bytes (64 hex or base64)");
  }
  return buf;
}

async function getDb() {
  return (await import("@/lib/db")).db;
}

export function seal(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [PREFIX, iv, cipher.getAuthTag(), ct]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
}

export function unseal(sealed: string): string {
  const [v, iv, tag, ct] = sealed.split(".");
  if (v !== PREFIX || !iv || !tag || !ct) throw new Error("malformed sealed value");
  const d = crypto.createDecipheriv(
    "aes-256-gcm",
    key(),
    Buffer.from(iv, "base64url"),
  );
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    d.update(Buffer.from(ct, "base64url")),
    d.final(),
  ]).toString("utf8");
}

export interface Credential {
  brand: string;
  channel: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  accountId: string;
  scopes: string;
}

export async function getCredential(
  brand: string,
  channel: string,
): Promise<Credential | null> {
  const db = await getDb();
  const row = await db.socialCredential.findUnique({
    where: { brand_channel: { brand, channel } },
  });
  if (!row) return null;
  return {
    brand: row.brand,
    channel: row.channel,
    accessToken: unseal(row.accessToken),
    refreshToken: row.refreshToken ? unseal(row.refreshToken) : null,
    expiresAt: row.expiresAt,
    accountId: row.accountId,
    scopes: row.scopes,
  };
}

export interface SaveInput {
  brand: string;
  channel: string;
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: Date | null;
  accountId: string;
  scopes?: string;
}

export async function saveCredential(input: SaveInput): Promise<void> {
  const data = {
    accessToken: seal(input.accessToken),
    refreshToken: input.refreshToken ? seal(input.refreshToken) : null,
    expiresAt: input.expiresAt ?? null,
    accountId: input.accountId,
    scopes: input.scopes ?? "",
  };
  const db = await getDb();
  await db.socialCredential.upsert({
    where: { brand_channel: { brand: input.brand, channel: input.channel } },
    create: { brand: input.brand, channel: input.channel, ...data },
    update: data,
  });
}

/** Refresh when fewer than this many ms remain on the access token. */
export const REFRESH_SKEW_MS = 5 * 60_000;

export type FreshToken =
  | { ok: true; accessToken: string; accountId: string; scopes: string }
  | { ok: false; error: string; notConnected?: boolean };

/**
 * A usable access token for (brand, channel). Refreshes when within the skew of
 * expiry and SAVES THE NEW REFRESH TOKEN — X and TikTok rotate it on every
 * refresh, and the old one dies the moment the new one is issued, so a refresh
 * whose result is not persisted would lock the brand out. Google returns no new
 * refresh token; the stored one is kept.
 *
 * Never throws.
 */
export async function freshAccessToken(
  brand: string,
  channel: string,
  now: number = Date.now(),
): Promise<FreshToken> {
  try {
    const cred = await getCredential(brand, channel);
    if (!cred) {
      return {
        ok: false,
        notConnected: true,
        error: `${channel} not connected for ${brand} — see /api/social/connect/${channel}?brand=${brand}`,
      };
    }
    const stale =
      cred.expiresAt !== null && cred.expiresAt.getTime() - now < REFRESH_SKEW_MS;
    if (!stale) {
      return {
        ok: true,
        accessToken: cred.accessToken,
        accountId: cred.accountId,
        scopes: cred.scopes,
      };
    }
    if (!cred.refreshToken || !isOAuthChannel(channel)) {
      return {
        ok: false,
        error: `${channel} token for ${brand} expired and has no refresh token — reconnect`,
      };
    }
    const res = await refreshTokens(channel as OAuthChannel, cred.refreshToken);
    if (!res.ok) {
      return { ok: false, error: `${channel} refresh failed: ${res.error}` };
    }
    const t = res.tokens;
    const next: SaveInput = {
      brand,
      channel,
      accessToken: t.accessToken,
      // Rotated token when the platform issues one; otherwise keep ours.
      refreshToken: t.refreshToken ?? cred.refreshToken,
      expiresAt: t.expiresInSec ? new Date(now + t.expiresInSec * 1000) : null,
      accountId: cred.accountId,
      scopes: t.scope ?? cred.scopes,
    };
    await saveCredential(next);
    return {
      ok: true,
      accessToken: t.accessToken,
      accountId: cred.accountId,
      scopes: next.scopes ?? "",
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "credential lookup failed",
    };
  }
}

export type LaneState =
  | "not-connected"
  | "ok"
  | "expiring"
  | "expired"
  | "unavailable";

export interface LaneStatus {
  brand: string;
  channel: string;
  state: LaneState;
  expiresAt?: string;
  accountId?: string;
  error?: string;
}

/** Without a refresh token the access token's expiry is a hard deadline. */
const EXPIRY_WARNING_MS = 14 * 86_400_000;

/**
 * Read-only status for the canary. Metadata only — it never decrypts, so it
 * works (and says so) even when SOCIAL_CREDENTIAL_KEY is unset.
 */
export async function laneStatus(
  brands: readonly string[],
  channels: readonly string[],
  now: number = Date.now(),
): Promise<LaneStatus[]> {
  let rows: {
    brand: string;
    channel: string;
    expiresAt: Date | null;
    refreshToken: string | null;
    accountId: string;
  }[];
  try {
    const db = await getDb();
    rows = await db.socialCredential.findMany({
      where: { brand: { in: [...brands] }, channel: { in: [...channels] } },
      select: {
        brand: true,
        channel: true,
        expiresAt: true,
        refreshToken: true,
        accountId: true,
      },
    });
  } catch (err: unknown) {
    const error = err instanceof Error ? err.message : "credential table unreadable";
    return brands.flatMap((brand) =>
      channels.map((channel) => ({
        brand,
        channel,
        state: "unavailable" as const,
        error,
      })),
    );
  }
  return brands.flatMap((brand) =>
    channels.map((channel): LaneStatus => {
      const row = rows.find((r) => r.brand === brand && r.channel === channel);
      if (!row) return { brand, channel, state: "not-connected" };
      const base = {
        brand,
        channel,
        accountId: row.accountId,
        expiresAt: row.expiresAt?.toISOString(),
      };
      if (!row.expiresAt) return { ...base, state: "ok" };
      const left = row.expiresAt.getTime() - now;
      // With a refresh token an expired access token self-heals on next post.
      if (row.refreshToken) return { ...base, state: "ok" };
      if (left <= 0) return { ...base, state: "expired" };
      if (left < EXPIRY_WARNING_MS) return { ...base, state: "expiring" };
      return { ...base, state: "ok" };
    }),
  );
}
