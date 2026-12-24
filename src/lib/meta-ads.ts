// Meta Marketing API wrapper — paid boosts of existing Facebook posts (kun#422).
//
// Every call here can spend real money, so the rules are strict: every function
// returns { ok, ... } | { ok:false, error } and never throws, Meta's own sentence
// (error_user_msg, else message) is passed through, and the token never appears
// in an error. Recipe proven live on act_1061546010306478 (see
// content/docs/marketing/campaigns.mdx): times are UNIX SECONDS (ISO strings were
// refused as "end date in the past"), no call_to_action on an existing post.

const GRAPH = "https://graph.facebook.com/v25.0";

export const NOT_CONNECTED = "Ads are not connected (META_ADS_TOKEN).";
export const SUDAN_REFUSED =
  "Meta does not allow ads that target Sudan (error #2641) — pick another country, for example SA.";

export type Fail = { ok: false; error: string };
export type AdStatus = "ACTIVE" | "PAUSED" | "DELETED";

// .trim(): a stray trailing newline in a secret breaks the header silently.
function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

export interface AdsConfig {
  token: string;
  account: string;
}

export function adsConfig(): ({ ok: true } & AdsConfig) | Fail {
  const token = env("META_ADS_TOKEN");
  const raw = env("META_AD_ACCOUNT_ID");
  if (!token) return { ok: false, error: NOT_CONNECTED };
  if (!raw) return { ok: false, error: "Ads are not connected (META_AD_ACCOUNT_ID)." };
  return { ok: true, token, account: raw.startsWith("act_") ? raw : `act_${raw}` };
}

/** META_ADS_COUNTRIES as a list of ISO codes; SA when unset. */
export function defaultCountries(): string[] {
  const list = env("META_ADS_COUNTRIES")
    .split(",")
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z]{2}$/.test(c));
  return list.length ? list : ["SA"];
}

/** A sentence when the list cannot be sent to Meta, else null. */
export function countryProblem(countries: string[]): string | null {
  if (countries.length === 0) return "Pick at least one country.";
  if (countries.some((c) => c.toUpperCase() === "SD")) return SUDAN_REFUSED;
  return null;
}

type GraphOk = { ok: true; data: Record<string, unknown> };

/** One Graph call; params that are objects/arrays are sent as JSON strings. */
async function graph(
  method: "GET" | "POST",
  path: string,
  token: string,
  params: Record<string, unknown> = {},
): Promise<GraphOk | Fail> {
  try {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null) continue;
      body.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
    }
    let url = `${GRAPH}/${path}`;
    const init: RequestInit = { method };
    if (method === "GET") {
      body.set("access_token", token);
      url += `?${body.toString()}`;
    } else {
      body.set("access_token", token);
      init.body = body;
      init.headers = { "Content-Type": "application/x-www-form-urlencoded" };
    }
    const res = await fetch(url, init);
    const json = (await res.json().catch(() => null)) as
      | (Record<string, unknown> & {
          error?: { message?: string; error_user_msg?: string; code?: number; error_subcode?: number };
        })
      | null;
    if (!res.ok || json?.error) {
      const e = json?.error;
      return {
        ok: false,
        error: e?.error_user_msg || e?.message || `Meta error ${res.status}`,
      };
    }
    return { ok: true, data: json ?? {} };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not reach Meta." };
  }
}

const idOf = (r: GraphOk): string | null =>
  typeof r.data.id === "string" ? r.data.id : null;

/**
 * The page-post id for an object_story_id. A video post's stored externalId may
 * be the VIDEO id: GET /{id}?fields=post_id answers the post. An id that already
 * holds "_" is used as is. Tries each token in turn (ads token, then Page token).
 */
export async function resolveStoryId(
  externalId: string,
  pageId: string,
  tokens: string[],
): Promise<{ ok: true; storyId: string; postId: string } | Fail> {
  if (externalId.includes("_")) {
    return { ok: true, storyId: externalId, postId: externalId.split("_").pop() ?? externalId };
  }
  let last = "Could not find the post on Facebook.";
  for (const token of tokens.filter(Boolean)) {
    const r = await graph("GET", externalId, token, { fields: "post_id" });
    if (r.ok && typeof r.data.post_id === "string" && r.data.post_id) {
      const postId = r.data.post_id.includes("_")
        ? (r.data.post_id.split("_").pop() ?? r.data.post_id)
        : r.data.post_id;
      return { ok: true, storyId: `${pageId}_${postId}`, postId };
    }
    if (!r.ok) last = r.error;
  }
  return { ok: false, error: last };
}

export interface LaunchInput {
  pageId: string;
  externalId: string;
  name: string;
  budgetCents: number;
  days: number;
  countries: string[];
  /** Extra tokens (the Page token) to try when resolving a video id. */
  pageToken?: string;
  /** Unix seconds; default now + 60s. */
  startUnix?: number;
}

export type Launched = {
  ok: true;
  postId: string;
  campaignId: string;
  adSetId: string;
  adId: string;
  startAt: Date;
  endAt: Date;
};

/** Campaign → ad set → creative → ad, all ACTIVE. On a failed step the campaign is deleted so nothing dangles. */
export async function launch(input: LaunchInput): Promise<Launched | Fail> {
  const cfg = adsConfig();
  if (!cfg.ok) return cfg;
  const problem = countryProblem(input.countries);
  if (problem) return { ok: false, error: problem };

  const story = await resolveStoryId(input.externalId, input.pageId, [cfg.token, input.pageToken ?? ""]);
  if (!story.ok) return story;

  const { token, account } = cfg;
  const startUnix = input.startUnix ?? Math.floor(Date.now() / 1000) + 60;
  const endUnix = startUnix + input.days * 86400;

  const campaign = await graph("POST", `${account}/campaigns`, token, {
    name: input.name,
    objective: "OUTCOME_ENGAGEMENT",
    special_ad_categories: [],
    is_adset_budget_sharing_enabled: false,
    status: "ACTIVE",
  });
  if (!campaign.ok) return campaign;
  const campaignId = idOf(campaign);
  if (!campaignId) return { ok: false, error: "Meta did not return a campaign id." };

  const abort = async (error: string): Promise<Fail> => {
    await graph("POST", campaignId, token, { status: "DELETED" });
    return { ok: false, error };
  };

  const adSet = await graph("POST", `${account}/adsets`, token, {
    name: input.name,
    campaign_id: campaignId,
    lifetime_budget: input.budgetCents,
    start_time: startUnix,
    end_time: endUnix,
    billing_event: "IMPRESSIONS",
    optimization_goal: "THRUPLAY",
    destination_type: "ON_VIDEO",
    bid_strategy: "LOWEST_COST_WITHOUT_CAP",
    targeting: {
      geo_locations: { countries: input.countries },
      age_min: 25,
      age_max: 65,
      targeting_automation: { advantage_audience: 0 },
      // No Audience Network: with automatic placements, 88% of the 12-23 boost's
      // impressions went to rewarded-video slots in other apps, not Reels.
      publisher_platforms: ["facebook", "instagram"],
    },
    status: "ACTIVE",
  });
  if (!adSet.ok) return abort(adSet.error);
  const adSetId = idOf(adSet);
  if (!adSetId) return abort("Meta did not return an ad set id.");

  const creative = await graph("POST", `${account}/adcreatives`, token, {
    name: input.name,
    object_story_id: story.storyId,
  });
  if (!creative.ok) return abort(creative.error);
  const creativeId = idOf(creative);
  if (!creativeId) return abort("Meta did not return a creative id.");

  const ad = await graph("POST", `${account}/ads`, token, {
    name: input.name,
    adset_id: adSetId,
    creative: { creative_id: creativeId },
    status: "ACTIVE",
  });
  if (!ad.ok) return abort(ad.error);
  const adId = idOf(ad);
  if (!adId) return abort("Meta did not return an ad id.");

  return {
    ok: true,
    postId: story.postId,
    campaignId,
    adSetId,
    adId,
    startAt: new Date(startUnix * 1000),
    endAt: new Date(endUnix * 1000),
  };
}

/** ACTIVE | PAUSED | DELETED on a campaign, ad set or ad. */
export async function setStatus(id: string, status: AdStatus): Promise<{ ok: true } | Fail> {
  const cfg = adsConfig();
  if (!cfg.ok) return cfg;
  const r = await graph("POST", id, cfg.token, { status });
  return r.ok ? { ok: true } : r;
}

/** New total (cents) and end for a live ad set. Meta may refuse lowering below what is spent: its sentence is returned. */
export async function setBudget(
  adSetId: string,
  budgetCents: number,
  endAt: Date,
): Promise<{ ok: true } | Fail> {
  const cfg = adsConfig();
  if (!cfg.ok) return cfg;
  const r = await graph("POST", adSetId, cfg.token, {
    lifetime_budget: budgetCents,
    end_time: Math.floor(endAt.getTime() / 1000),
  });
  return r.ok ? { ok: true } : r;
}

/** Delete the campaign (and with it the ad set and ad). */
export async function remove(campaignId: string): Promise<{ ok: true } | Fail> {
  return setStatus(campaignId, "DELETED");
}

export interface Numbers {
  spentCents: number;
  reach: number;
  impressions: number;
  plays: number;
}

const sumActions = (v: unknown): number =>
  Array.isArray(v)
    ? v.reduce((n: number, a: { value?: string | number }) => n + (Number(a?.value) || 0), 0)
    : 0;

/** Lifetime spend, reach, impressions and ThruPlays of one ad. */
export async function readNumbers(adId: string): Promise<({ ok: true } & Numbers) | Fail> {
  const cfg = adsConfig();
  if (!cfg.ok) return cfg;
  const r = await graph("GET", `${adId}/insights`, cfg.token, {
    fields: "spend,reach,impressions,video_thruplay_watched_actions",
    date_preset: "maximum",
  });
  if (!r.ok) return r;
  const row = (Array.isArray(r.data.data) ? r.data.data[0] : null) as Record<string, unknown> | null;
  // No row yet = nothing delivered yet, not an error.
  return {
    ok: true,
    spentCents: Math.round((Number(row?.spend) || 0) * 100),
    reach: Number(row?.reach) || 0,
    impressions: Number(row?.impressions) || 0,
    plays: sumActions(row?.video_thruplay_watched_actions),
  };
}
