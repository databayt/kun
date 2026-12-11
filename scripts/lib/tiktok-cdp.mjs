// A brand's own TikTok Chrome, read over CDP with nothing but Node (no Playwright): is it up, is it signed in.
// Shared by scripts/social-tiktok-studio.mjs (the sender) and scripts/tiktok-chrome-login.mjs (the one-time sign-in).
//
// One long-lived login, one Chrome profile, one port: mkan is :9223 and is never used here (mkan's launchd
// job com.databayt.tiktok-chrome). Balqalam is :9224. The session vault (:9222) is a person's browser.
import { homedir } from "node:os";
import { join } from "node:path";

const HOME = homedir();

/** brand → its Chrome. Add a brand here only with a port and a profile of its own. */
export const TIKTOK_BRANDS = {
  balqalam: {
    port: 9224,
    profile: join(HOME, ".claude", "chrome-tiktok-balqalam-profile"),
    label: "com.databayt.tiktok-chrome-balqalam",
    // The page's @handle, only used to build a link when Studio shows no post URL; a post id resolves under any handle.
    handle: (process.env.TIKTOK_HANDLE_BALQALAM || "balqalam").replace(/^@/, ""),
  },
};

const FORBIDDEN_PORTS = new Set([9222, 9223]); // the vault, and mkan's TikTok Chrome

/** The brand's config, or throws a sentence. Refuses a port or profile that belongs to someone else. */
export function brandChrome(brand) {
  const c = TIKTOK_BRANDS[brand];
  if (!c) throw new Error(`unknown brand "${brand}" — known: ${Object.keys(TIKTOK_BRANDS).join(", ")}`);
  if (FORBIDDEN_PORTS.has(c.port)) throw new Error(`:${c.port} is not ${brand}'s Chrome`);
  if (/chrome-tiktok-profile|chrome-debug-profile/.test(c.profile)) throw new Error(`${c.profile} is another login's profile`);
  return c;
}

export const cdpUrl = (port) => `http://127.0.0.1:${port}`;

/** The browser-level websocket URL when the Chrome on `port` answers, else null. */
export async function browserWs(port) {
  try {
    const res = await fetch(`${cdpUrl(port)}/json/version`, { signal: AbortSignal.timeout(2_000) });
    if (!res.ok) return null;
    return (await res.json()).webSocketDebuggerUrl ?? null;
  } catch {
    return null;
  }
}

export const cdpUp = async (port) => (await browserWs(port)) !== null;

/** One CDP command on the browser target; resolves with its result, rejects on error or timeout. */
export async function cdpCall(port, method, params = {}, timeoutMs = 8_000) {
  const url = await browserWs(port);
  if (!url) throw new Error(`no Chrome on :${port}`);
  const ws = new WebSocket(url);
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} timed out`)), timeoutMs);
      ws.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error(`websocket to :${port} failed`));
      });
      ws.addEventListener("open", () => ws.send(JSON.stringify({ id: 1, method, params })));
      ws.addEventListener("message", (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id !== 1) return;
        clearTimeout(timer);
        if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
        else resolve(msg.result);
      });
    });
  } finally {
    try {
      ws.close();
    } catch {
      /* already closed */
    }
  }
}

/** Signed in = a live `sessionid` cookie for tiktok.com — read from the jar, no page, no /login redirect. */
export async function tiktokSignedIn(port) {
  const { cookies } = await cdpCall(port, "Storage.getCookies");
  const now = Date.now() / 1000;
  return (cookies ?? []).some(
    (c) =>
      c.name === "sessionid" &&
      c.value &&
      /(^|\.)tiktok\.com$/.test(String(c.domain).replace(/^\./, "")) &&
      (c.expires === -1 || c.expires > now),
  );
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
