/**
 * The voice brain's short company brief, shared by every Worker instance (kun#449). It was kept in one isolate's memory,
 * so a turn almost always met an isolate without it and Haiku answered with no sprint, tasks or team. Now: this
 * isolate's memory first, then the Workers cache (shared by the instances in the data center that placement keeps next
 * to the database), and only then a build, waited for up to `budgetMs`. The Kun app asks for one when a conversation
 * starts (`/api/machine/talk/warm`), so the first turn already finds it.
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { MachineAuth } from "./auth";
import type { Department } from "./contract";
import { allowedScopes } from "@/lib/mcp/tools";
import { searchChunks } from "@/lib/knowledge/store";
import { buildVoiceBrief, realVoiceBriefDeps, scrubSection, unlink, whoYouAre } from "./voice-brief";

export interface BriefWho {
  login: string;
  lang: "ar" | "en";
  dept?: string;
  repo?: string;
}

/** A brief is rebuilt after this long; the stale one is still served while the new one builds. */
export const BRIEF_TTL_MS = 10 * 60_000;
/** The cache keeps an entry a little longer than it is fresh, so a stale brief is there to serve. */
const CACHE_SECONDS = 30 * 60;

const local = new Map<string, { at: number; text: string }>();
const building = new Map<string, Promise<string | null>>();

const keyOf = (w: BriefWho) =>
  `${w.login}|${w.dept ?? ""}|${w.repo ?? ""}|${w.lang}`;
const cacheUrl = (key: string) =>
  `https://kun-brief.internal/v1/${encodeURIComponent(key)}`;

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
    .then(async ({ brief }) => {
      const at = Date.now();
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
): Promise<string> {
  const key = keyOf(who);
  const now = Date.now();
  let hit = local.get(key) ?? null;
  if (!hit || now - hit.at >= BRIEF_TTL_MS) {
    const shared = await readShared(key);
    if (shared && (!hit || shared.at > hit.at)) {
      hit = shared;
      local.set(key, shared);
    }
  }
  if (hit && now - hit.at < BRIEF_TTL_MS) return hit.text;
  const job = build(auth, who);
  if (hit) return hit.text;
  return (await within(job, budgetMs)) ?? whoYouAre(who.lang);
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

// ---- the question's own knowledge -------------------------------------------------------------------

const STOP = new Set(
  (
    "the a an and or but of to in on at for with from by is are was were be been am do does did have has had what which who whom whose when where why how " +
    "this that these those it its i me my we our you your he she they them their there here can could would should will shall may might must " +
    "about tell give show me please just now right today again also some any all more most much many very not no yes ok okay like know want need let " +
    "في من على إلى الى عن مع هذا هذه ذلك تلك هو هي هم نحن انا أنا انت أنت ما ماذا من هل كيف متى أين اين لماذا كم أي اي التي الذي الذين و او أو ثم لكن " +
    "عندي عندنا لدي لدينا كان كانت يكون الآن الان اليوم ممكن أريد اريد نريد قل اخبرني أخبرني"
  ).split(/\s+/),
);

/** The words of a spoken question worth searching for: no filler, no short words, at most eight, any of them may match. */
export function keywords(text: string): string {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
  return [...new Set(words)].slice(0, 8).join(" or ");
}

/** A search hit as the voice reads it: title, heading, the excerpt without links. */
const NOTES_CAP = 2_500;

/** What the knowledge base holds for this question, within the person's scopes; null when nothing matched. */
export async function questionNotes(auth: MachineAuth, text: string): Promise<string | null> {
  const query = keywords(text);
  if (!query) return null;
  const hits = await searchChunks({ query, scopes: allowedScopes({ kind: "member", auth }), limit: 3 });
  const blocks = hits.map((h) => scrubSection(`${h.title}${h.heading ? ` — ${h.heading}` : ""}: ${unlink(h.excerpt).replace(/\s+/g, " ")}`)).filter((b): b is string => !!b);
  let out = blocks.join("\n");
  while (new TextEncoder().encode(out).length > NOTES_CAP && blocks.length > 1) out = (blocks.pop(), blocks.join("\n"));
  return out.trim() ? out.slice(0, NOTES_CAP) : null;
}
