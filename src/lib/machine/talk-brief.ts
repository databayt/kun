/**
 * The voice brain's short company brief, shared by every Worker instance (kun#449). It was kept in one isolate's memory,
 * so a turn almost always met an isolate without it and Haiku answered with no sprint, tasks or team. Now: this
 * isolate's memory first, then the Workers cache (shared by the instances in the data center that placement keeps next
 * to the database), and only then a build, waited for up to `budgetMs`. The Kun app asks for one when a conversation
 * starts (`/api/machine/talk/warm`), so the first turn already finds it.
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { MachineAuth } from "./auth";
import type { Department, TalkBriefFrom } from "./contract";
import { buildVoiceBrief, realVoiceBriefDeps, whoYouAre } from "./voice-brief";

export interface BriefWho {
  login: string;
  lang: "ar" | "en";
  dept?: string;
  repo?: string;
}

/** Bump when the brief's shape changes: the shared cache outlives a deploy, and an old brief would be served for its TTL. */
export const BRIEF_VERSION = "v3";

/** A brief is rebuilt after this long; the stale one is still served while the new one builds. */
export const BRIEF_TTL_MS = 10 * 60_000;
/** The cache keeps an entry a little longer than it is fresh, so a stale brief is there to serve. */
const CACHE_SECONDS = 30 * 60;

const local = new Map<string, { at: number; text: string }>();
const building = new Map<string, Promise<string | null>>();

const keyOf = (w: BriefWho) =>
  `${w.login}|${w.dept ?? ""}|${w.repo ?? ""}|${w.lang}`;
const cacheUrl = (key: string) =>
  `https://kun-brief.internal/${BRIEF_VERSION}/${encodeURIComponent(key)}`;

/** The Workers cache, or null outside Workers (local dev, tests). */
function sharedCache(): Cache | null {
  const c = (globalThis as { caches?: { default?: Cache } }).caches;
  return c?.default ?? null;
}

async function readShared(
  key: string,
): Promise<{ at: number; text: string } | null> {
  const cache = sharedCache();
  if (!cache) return null;
  try {
    const hit = await cache.match(cacheUrl(key));
    if (!hit) return null;
    const at = Number(hit.headers.get("x-built-at") ?? 0);
    return { at, text: await hit.text() };
  } catch {
    return null;
  }
}

async function writeShared(
  key: string,
  at: number,
  text: string,
): Promise<void> {
  const cache = sharedCache();
  if (!cache) return;
  try {
    await cache.put(
      cacheUrl(key),
      new Response(text, {
        headers: {
          "cache-control": `max-age=${CACHE_SECONDS}`,
          "x-built-at": String(at),
          "content-type": "text/plain; charset=utf-8",
        },
      }),
    );
  } catch {
    /* a missed write only means the next turn builds again */
  }
}

/** On Workers the isolate may stop when the response ends: keep a background job alive. */
function keepAlive(job: Promise<unknown>): void {
  try {
    getCloudflareContext().ctx.waitUntil(job);
  } catch {
    /* not on Workers: the promise just runs */
  }
}

/** Builds the brief once per key at a time, and stores it in both layers. */
function build(auth: MachineAuth, who: BriefWho): Promise<string | null> {
  const key = keyOf(who);
  const running = building.get(key);
  if (running) return running;
  const job = buildVoiceBrief(realVoiceBriefDeps(auth), {
    login: who.login,
    dept: who.dept as Department | undefined,
    repo: who.repo,
    lang: who.lang,
    size: "short",
  })
    .then(async ({ brief, sections }) => {
      // A brief that lost the sprint (its fetch has a 3 s limit) is fresh for a minute, not ten: the next turn rebuilds it.
      const at = Date.now() - (sections.includes("Company now") ? 0 : BRIEF_TTL_MS - 60_000);
      if (local.size > 200) local.clear();
      local.set(key, { at, text: brief });
      await writeShared(key, at, brief);
      return brief;
    })
    .catch(() => null)
    .finally(() => building.delete(key));
  building.set(key, job);
  keepAlive(job);
  return job;
}

const within = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => resolve(v),
      () => resolve(null),
    ).finally(() => clearTimeout(timer));
  });

/**
 * The brief for this person and place: fresh from memory or the shared cache; stale ones are served while a new one
 * builds; with none at all, a build is waited for up to `budgetMs`, then "who you are" stands in (and the build
 * finishes in the background for the next turn).
 */
export async function shortBrief(
  auth: MachineAuth,
  who: BriefWho,
  budgetMs: number,
  seen?: (from: TalkBriefFrom) => void,
): Promise<string> {
  const key = keyOf(who);
  const now = Date.now();
  let hit = local.get(key) ?? null;
  let fromShared = false;
  if (!hit || now - hit.at >= BRIEF_TTL_MS) {
    const shared = await readShared(key);
    if (shared && (!hit || shared.at > hit.at)) {
      hit = shared;
      fromShared = true;
      local.set(key, shared);
    }
  }
  if (hit && now - hit.at < BRIEF_TTL_MS) {
    seen?.(fromShared ? "shared" : "memory");
    return hit.text;
  }
  const job = build(auth, who);
  if (hit) {
    seen?.("stale");
    return hit.text;
  }
  const built = await within(job, budgetMs);
  seen?.(built === null ? "fallback" : "built");
  return built ?? whoYouAre(who.lang);
}

/** Builds the brief now and waits for it (the warm route): its sections, for the app's log. */
export async function warmBrief(
  auth: MachineAuth,
  who: BriefWho,
): Promise<boolean> {
  const key = keyOf(who);
  const hit = local.get(key) ?? (await readShared(key));
  if (hit && Date.now() - hit.at < BRIEF_TTL_MS) return true;
  return (await build(auth, who)) !== null;
}

/** Tests: forget every brief this isolate holds. */
export function forgetBriefs(): void {
  local.clear();
  building.clear();
}
