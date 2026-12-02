import { guestKey } from "./livekit";

/** The public origin of the guest page: the same env the social links use, else the production site. */
export function guestOrigin(): string {
  const o = (process.env.SOCIAL_PUBLIC_URL || process.env.AUTH_URL || "").trim().replace(/\/+$/, "");
  return /^https?:\/\//.test(o) ? o : "https://kun.databayt.org";
}

/** `<origin>/<lang>/meet/<room>?k=<key>` — what a client opens to join without an account. */
export async function guestUrlFor(secret: string, room: string, lang: "en" | "ar" = "en"): Promise<string> {
  return `${guestOrigin()}/${lang}/meet/${room}?k=${await guestKey(secret, room)}`;
}
