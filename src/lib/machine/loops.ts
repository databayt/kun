// The loop config store, pure: defaults, merge and validation for GET/PUT /api/machine/loops/<loop>/config (kun#376).
// No database here; the route (src/app/api/machine/loops/[loop]/config/route.ts) reads and writes the LoopConfig row.
import { z } from "zod";
import {
  DISTRIBUTION_CHANNEL_IDS,
  defaultChannels,
} from "@/components/root/social/config";
import { PRODUCTS } from "@/components/root/social/products";

export const LOOPS = ["social", "outreach"] as const;
export type LoopId = (typeof LOOPS)[number];
export const isLoopId = (s: string): s is LoopId =>
  (LOOPS as readonly string[]).includes(s);

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM");
const key = (re: RegExp) => z.string().regex(re);
const brandKey = key(/^[a-z0-9][a-z0-9-]{0,39}$/);
const channelKey = key(/^[a-z][a-z0-9_-]{0,29}$/);
const modelId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/);
const stepKey = key(/^[a-z][a-z0-9_-]{0,29}$/);

const networkSchema = z
  .object({ on: z.boolean(), shareWith: channelKey.optional() })
  .strict();

const brandSchema = z
  .object({ networks: z.record(channelKey, networkSchema) })
  .strict()
  .superRefine((b, ctx) => {
    for (const [ch, n] of Object.entries(b.networks)) {
      if (n.shareWith === undefined) continue;
      if (n.shareWith === ch || !(n.shareWith in b.networks))
        ctx.addIssue({
          code: "custom",
          path: ["networks", ch, "shareWith"],
          message: "shareWith must name another network of the same brand",
        });
    }
  });

export const numbersSchema = z
  .object({
    stockFloor: z.number().int().min(0).max(1000),
    digestEvery: z.number().int().min(1).max(100),
    pauseMinutes: z.number().int().min(0).max(1440),
    dailyCap: z.number().int().min(0).max(500),
    quietStart: hhmm,
    quietEnd: hhmm,
    cronTime: hhmm,
  })
  .strict();

export const loopConfigSchema = z
  .object({
    brands: z.record(brandKey, brandSchema).refine(
      (b) => Object.keys(b).length <= 30,
      "at most 30 brands",
    ),
    models: z.record(stepKey, modelId),
    numbers: numbersSchema,
  })
  .strict();

export type LoopConfigData = z.infer<typeof loopConfigSchema>;

/** The wire shape of GET and PUT responses. Version 0 / null stamps = no row yet, the defaults. */
export interface LoopConfigDoc {
  loop: LoopId;
  version: number;
  updatedAt: string | null;
  updatedBy: string | null;
  config: LoopConfigData;
}

export const putLoopConfigSchema = z
  .object({ baseVersion: z.number().int().min(0), config: loopConfigSchema })
  .strict();

const CORE_BRANDS = ["hogwarts", "mkan", "kun", "databayt"];

/** The defaults when no row exists. Social: every brand id of products.ts plus the core four, networks from defaultChannels(brand) on, the rest off. */
export function defaultConfig(loop: LoopId): LoopConfigData {
  if (loop === "outreach") {
    return {
      brands: Object.fromEntries(
        CORE_BRANDS.map((b) => [
          b,
          { networks: { whatsapp: { on: true }, email: { on: false } } },
        ]),
      ),
      models: { chat: "claude-haiku-5-5", digest: "claude-haiku-5-5", enrich: "claude-haiku-5-5" },
      numbers: {
        stockFloor: 20,
        digestEvery: 10,
        pauseMinutes: 60,
        dailyCap: 10,
        quietStart: "20:00",
        quietEnd: "09:00",
        cronTime: "08:00",
      },
    };
  }
  const ids = [...new Set([...CORE_BRANDS, ...PRODUCTS.map((p) => p.id)])];
  return {
    brands: Object.fromEntries(
      ids.map((b) => {
        const on = new Set<string>(defaultChannels(b));
        return [
          b,
          {
            networks: Object.fromEntries(
              DISTRIBUTION_CHANNEL_IDS.map((c) => [c, { on: on.has(c) }]),
            ),
          },
        ];
      }),
    ),
    models: { rewrite: "claude-haiku-5-5", digest: "claude-haiku-5-5" },
    numbers: {
      stockFloor: 21,
      digestEvery: 10,
      pauseMinutes: 60,
      dailyCap: 3,
      quietStart: "22:00",
      quietEnd: "07:00",
      cronTime: "08:00",
    },
  };
}

/** A stored config laid over the defaults: brands, networks, models and numbers the row lacks come from the defaults; what the row has wins. */
export function mergeConfig(loop: LoopId, stored: unknown): LoopConfigData {
  const base = defaultConfig(loop);
  if (typeof stored !== "object" || stored === null) return base;
  const s = stored as Partial<LoopConfigData>;
  const brands: LoopConfigData["brands"] = { ...base.brands };
  for (const [b, v] of Object.entries(s.brands ?? {})) {
    brands[b] = { networks: { ...(base.brands[b]?.networks ?? {}), ...(v?.networks ?? {}) } };
  }
  return {
    brands,
    models: { ...base.models, ...(s.models ?? {}) },
    numbers: { ...base.numbers, ...(s.numbers ?? {}) },
  };
}

export type Validated =
  | { ok: true; config: LoopConfigData }
  | { ok: false; errors: string[] };

/** Validate a config for one loop: the shape and bounds, and that every step the loop runs still has a model. */
export function validateConfig(loop: LoopId, input: unknown): Validated {
  const r = loopConfigSchema.safeParse(input);
  if (!r.success)
    return {
      ok: false,
      errors: r.error.issues.map((i) => `${i.path.join(".") || "config"}: ${i.message}`),
    };
  const errors = Object.keys(defaultConfig(loop).models)
    .filter((step) => !(step in r.data.models))
    .map((step) => `models.${step}: required for the ${loop} loop`);
  return errors.length ? { ok: false, errors } : { ok: true, config: r.data };
}

/** The networks a brand has switched on, for withDefaultChannels(product, channels, media, enabled). Null when the brand is not in the config (the caller keeps its default channels). */
export function enabledNetworks(config: LoopConfigData, brand: string): string[] | null {
  const b = config.brands[brand];
  if (!b) return null;
  return Object.entries(b.networks)
    .filter(([, n]) => n.on)
    .map(([c]) => c);
}

/** The most the outreach loop may send a day while the domain's mail is young (kun: three a day for the whole company). */
export const OUTREACH_MAX_DAILY_CAP = 10;

export type ConfigRefusal =
  | { status: 403; error: "whatsapp_closed" }
  | { status: 400; error: "daily_cap_too_high"; max: number };

/**
 * What no PUT may do to the outreach config, whoever sends it: turn ON the Hogwarts WhatsApp network (first WhatsApp messages to
 * schools are closed), or set numbers.dailyCap above 10. Only a change is refused: a value already stored, or the default, may be
 * sent back as it is. `current` is the config in force now (readLoopConfig); null for a loop that has no such rules.
 */
export function guardConfig(loop: LoopId, next: LoopConfigData, current: LoopConfigData): ConfigRefusal | null {
  if (loop !== "outreach") return null;
  const was = current.brands.hogwarts?.networks.whatsapp?.on === true;
  if (next.brands.hogwarts?.networks.whatsapp?.on === true && !was) return { status: 403, error: "whatsapp_closed" };
  if (next.numbers.dailyCap > OUTREACH_MAX_DAILY_CAP && next.numbers.dailyCap !== current.numbers.dailyCap)
    return { status: 400, error: "daily_cap_too_high", max: OUTREACH_MAX_DAILY_CAP };
  return null;
}
