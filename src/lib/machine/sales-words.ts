// The words of Sales for the Machine app (Messages tab): the funnel's texts, the openers, and suggestions a teammate proposes for
// either. A suggestion changes nothing that is sent: the owner's Mac accepts it (the app runs its local edit, or
// scripts/sales/funnel-apply.mjs writes the next funnel version). Logic only; the routes in src/app/api/machine/sales/
// {funnel,openers,suggestions}/ are thin. The JSON is compiled in (sales-words-data.ts): the Worker has no fs.
import { z } from "zod";
import { canPush, updateKey, type Store } from "./sales";
import type { Profile } from "./profiles";
import { FUNNELS, OPENER_FILES } from "./sales-words-data";

export const SUGGESTIONS_KEY = "sales:suggestions";
export const MAX_SUGGESTIONS = 200;
export const MAX_BODY = 4000;
export const FUNNEL_BRANDS = ["hogwarts", "mkan", "kun", "databayt"] as const;
export type FunnelBrand = (typeof FUNNEL_BRANDS)[number];
export type Bilingual = { ar: string; en: string };

// ---------------------------------------------------------------------------------------------
// The funnel, compiled for the screen
// ---------------------------------------------------------------------------------------------

export interface FunnelPart {
  path: string;
  label: Bilingual;
  lang: "ar" | "en";
  text: string;
}
export interface FunnelStage {
  id: string;
  goal: Bilingual;
  owner: string;
  parts: FunnelPart[];
}
export interface FunnelBrandDoc {
  brand: FunnelBrand;
  version: number;
  stages: FunnelStage[];
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null;
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A template is a list of lines joined by a newline (or already one string); null when the field holds no text. */
export function textOf(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (Array.isArray(v) && v.every((l) => typeof l === "string"))
    return (v as string[]).join("\n");
  return null;
}

const LANGS = ["ar", "en"] as const;
const bi = (v: unknown): Bilingual => ({
  ar: str(obj(v)?.ar),
  en: str(obj(v)?.en),
});

/** The parts of one stage: its message, each silence step's, each branch's reply (where it has words). Order: message, silence, branches. */
export function stageParts(stage: Json): FunnelPart[] {
  const id = str(stage.id);
  const parts: FunnelPart[] = [];
  const add = (holder: Json, base: string, label: Bilingual) => {
    for (const lang of LANGS) {
      const text = textOf(holder[lang]);
      if (text !== null)
        parts.push({ path: `${base}.${lang}`, label, lang, text });
    }
  };
  add(stage, id, { en: "Message", ar: "الرسالة" });
  const steps = obj(stage.silence)?.steps;
  (Array.isArray(steps) ? steps : []).forEach((s, i) => {
    const o = obj(s);
    if (!o) return;
    const days = typeof o.afterDays === "number" ? o.afterDays : null;
    add(o, `${id}.silence.${i}`, {
      en: `Follow-up ${i + 1}${days === null ? "" : `, after ${days} days`}`,
      ar: `المتابعة ${i + 1}${days === null ? "" : `، بعد ${days} أيام`}`,
    });
  });
  (Array.isArray(stage.branches) ? stage.branches : []).forEach((b, i) => {
    const o = obj(b);
    if (!o) return;
    const when = str(o.when);
    add(o, `${id}.branch.${i}`, { en: `If: ${when}`, ar: `إذا: ${when}` });
  });
  return parts;
}

export function compileFunnel(
  brand: FunnelBrand,
  file: unknown = FUNNELS[brand],
): FunnelBrandDoc {
  const f = obj(file) ?? {};
  const stages = (Array.isArray(f.stages) ? f.stages : [])
    .map(obj)
    .filter((s): s is Json => !!s && !!str(s.id));
  return {
    brand,
    version: typeof f.version === "number" ? f.version : 1,
    stages: stages.map((s) => ({
      id: str(s.id),
      goal: bi(s.goal),
      owner: str(s.owner),
      parts: stageParts(s),
    })),
  };
}

export const compileFunnels = (): FunnelBrandDoc[] =>
  FUNNEL_BRANDS.map((b) => compileFunnel(b));

/** The text now at one funnel path, or null when there is no such part. */
export function funnelText(brand: FunnelBrand, path: string): string | null {
  const doc = compileFunnel(brand);
  for (const st of doc.stages)
    for (const p of st.parts) if (p.path === path) return p.text;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Openers
// ---------------------------------------------------------------------------------------------

export interface OpenerItem {
  brand: string;
  lane: string;
  id: string;
  lang: string;
  channel: string;
  angle: string | null;
  active: boolean | null;
  text: string;
}

/** The hogwarts schools openers are the Mac's variants (state.variants); `lane` is their channel there (email or whatsapp). */
export function variantItems(variants: unknown): OpenerItem[] {
  const list = obj(variants)?.variants;
  return (Array.isArray(list) ? list : []).flatMap((v) => {
    const o = obj(v);
    const text = o ? textOf(o.body) : null;
    if (!o || !str(o.id) || text === null) return [];
    return [
      {
        brand: "hogwarts",
        lane: "schools",
        id: str(o.id),
        lang: str(o.lang),
        channel: str(o.lane) || str(o.channel),
        angle: str(o.angle) || null,
        active: typeof o.active === "boolean" ? o.active : null,
        text,
      },
    ];
  });
}

/** The other lanes' openers, from departments/sales/openers/<brand>/*.json: messages first, then follow-ups; none is "active". */
export function laneItems(
  brand: string,
  files: Record<string, unknown> = OPENER_FILES[brand] ?? {},
): OpenerItem[] {
  const out: OpenerItem[] = [];
  for (const [lane, file] of Object.entries(files)) {
    const f = obj(file);
    if (!f) continue;
    const channels = Array.isArray(f.channel)
      ? f.channel.filter((c): c is string => typeof c === "string")
      : [];
    const channel = channels.includes("email")
      ? "email"
      : (channels[0] ?? "email");
    for (const key of ["messages", "followUps"] as const) {
      for (const m of Array.isArray(f[key]) ? (f[key] as unknown[]) : []) {
        const o = obj(m);
        const text = o ? textOf(o.body) : null;
        if (!o || !str(o.id) || text === null) continue;
        out.push({
          brand,
          lane,
          id: str(o.id),
          lang: str(o.lang),
          channel,
          angle: str(o.angle) || null,
          active: null,
          text,
        });
      }
    }
  }
  return out;
}

/** Active ones first, then the rest in file order. */
export function openersFor(
  brand: string | null,
  variants: unknown,
): OpenerItem[] {
  const brands = brand ? [brand] : [...FUNNEL_BRANDS];
  const items = brands.flatMap((b) =>
    b === "hogwarts"
      ? [...variantItems(variants), ...laneItems(b)]
      : laneItems(b),
  );
  return [
    ...items.filter((i) => i.active === true),
    ...items.filter((i) => i.active !== true),
  ];
}

// ---------------------------------------------------------------------------------------------
// Suggestions
// ---------------------------------------------------------------------------------------------

const OPENER_BLANKS = ["school", "video", "deck", "price", "line"];
// eslint-disable-next-line no-control-regex
const badChar = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;
const blanksIn = (s: string): string[] => [
  ...new Set([...s.matchAll(/\{([^{}\n]*)\}/g)].map((m) => m[1])),
];
const openerId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._@-]{0,79}$/);
const funnelPath = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,39}(\.(silence|branch)\.\d{1,2})?\.(ar|en)$/);

export const targetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("opener"), id: openerId }).strict(),
  z
    .object({
      kind: z.literal("funnel"),
      brand: z.enum(FUNNEL_BRANDS),
      path: funnelPath,
    })
    .strict(),
]);
export type Target = z.infer<typeof targetSchema>;

const words = z
  .string()
  .max(MAX_BODY)
  .refine((s) => !badChar.test(s));
export const suggestSchema = z
  .object({
    target: targetSchema,
    before: words,
    body: words.refine((s) => s.trim().length >= 1, "empty"),
    note: z
      .string()
      .trim()
      .max(500)
      .refine((s) => !badChar.test(s))
      .nullish(),
  })
  .strict();
export type SuggestInput = z.infer<typeof suggestSchema>;
export const decideSchema = z
  .object({
    id: z.string().uuid(),
    state: z.enum(["accepted", "declined"]),
    reason: z
      .string()
      .trim()
      .max(500)
      .refine((s) => !badChar.test(s))
      .nullish(),
  })
  .strict();
export const deleteSchema = z.object({ id: z.string().uuid() }).strict();

export interface Suggestion {
  id: string;
  target: Target;
  before: string;
  body: string;
  note: string | null;
  by: string;
  at: string;
  state: "waiting" | "accepted" | "declined";
  decidedBy: string | null;
  decidedAt: string | null;
  reason: string | null;
}

/** One key per target, so "the same target" is a string compare. */
export const targetKey = (t: Target): string =>
  t.kind === "opener" ? `opener:${t.id}` : `funnel:${t.brand}:${t.path}`;

export const canSuggest = (p: Profile): boolean =>
  p.departments.includes("sales");
export { canPush };

export function suggestionsOf(v: unknown): Suggestion[] {
  return (Array.isArray(v) ? v : [])
    .map((x) => obj(x))
    .filter(
      (x): x is Json & Suggestion =>
        !!x &&
        typeof x.id === "string" &&
        typeof x.body === "string" &&
        typeof x.by === "string" &&
        typeof x.at === "string" &&
        targetSchema.safeParse(x.target).success,
    )
    .map((x) => ({
      id: x.id,
      target: x.target as Target,
      before: str(x.before),
      body: x.body,
      note: typeof x.note === "string" ? x.note : null,
      by: x.by,
      at: x.at,
      state:
        x.state === "accepted" || x.state === "declined"
          ? (x.state as Suggestion["state"])
          : "waiting",
      decidedBy: typeof x.decidedBy === "string" ? x.decidedBy : null,
      decidedAt: typeof x.decidedAt === "string" ? x.decidedAt : null,
      reason: typeof x.reason === "string" ? x.reason : null,
    }))
    .sort((a, b) => b.at.localeCompare(a.at));
}

export type Refusal = {
  error:
    | "bad_target"
    | "bad_blank"
    | "stale_before"
    | "not_found"
    | "forbidden"
    | "not_waiting";
  status: 400 | 403 | 404 | 409;
  blank?: string;
};

/**
 * Does this suggestion fit its target? An opener: only {school} {video} {deck} {price} {line} (or a blank the opener already has). A funnel text:
 * a blank of the file's own `placeholders` (or one the text already has), and `before` is what the file says now.
 * `variants` is the pushed state's variants document, where the hogwarts school openers live.
 */
export function checkSuggestion(
  input: SuggestInput,
  variants: unknown,
): Refusal | null {
  const t = input.target;
  let known: string | null;
  let allowed: string[];
  if (t.kind === "opener") {
    known =
      [
        ...variantItems(variants),
        ...FUNNEL_BRANDS.flatMap((b) => laneItems(b)),
      ].find((i) => i.id === t.id)?.text ?? null;
    if (known === null) return { error: "bad_target", status: 400 };
    allowed = OPENER_BLANKS;
  } else {
    known = funnelText(t.brand, t.path);
    if (known === null) return { error: "bad_target", status: 400 };
    if (input.before !== known) return { error: "stale_before", status: 409 };
    allowed = Object.keys(obj(obj(FUNNELS[t.brand])?.placeholders) ?? {});
  }
  const ok = new Set([...allowed, ...blanksIn(known)]);
  const bad = blanksIn(input.body).find((b) => !ok.has(b));
  return bad === undefined
    ? null
    : { error: "bad_blank", status: 400, blank: bad };
}

/** Oldest decided ones go first, then the oldest waiting, until at most MAX_SUGGESTIONS stay (input newest first). */
export function trim(list: Suggestion[]): Suggestion[] {
  let over = list.length - MAX_SUGGESTIONS;
  if (over <= 0) return list;
  const drop = new Set<string>();
  for (const s of [...list].reverse().filter((x) => x.state !== "waiting"))
    if (over-- > 0) drop.add(s.id);
  for (const s of [...list].reverse().filter((x) => x.state === "waiting"))
    if (over-- > 0) drop.add(s.id);
  return list.filter((s) => !drop.has(s.id));
}

type Result<T> = Promise<({ ok: true } & T) | ({ ok: false } & Refusal)>;
const refuse = (r: Refusal) => ({ ok: false as const, ...r });

/** Adds a suggestion; a waiting one by the same person for the same target is replaced. Safe against concurrent writers. */
export async function addSuggestion(
  store: Store,
  input: SuggestInput,
  by: string,
  variants: unknown,
  now: Date = new Date(),
  newId: () => string = () => crypto.randomUUID(),
): Result<{ suggestion: Suggestion }> {
  const bad = checkSuggestion(input, variants);
  if (bad) return refuse(bad);
  const suggestion: Suggestion = {
    id: newId(),
    target: input.target,
    before: input.before,
    body: input.body,
    note: input.note?.trim() || null,
    by,
    at: now.toISOString(),
    state: "waiting",
    decidedBy: null,
    decidedAt: null,
    reason: null,
  };
  const key = targetKey(input.target);
  await updateKey(store, SUGGESTIONS_KEY, by, (cur) => {
    const rest = suggestionsOf(cur).filter(
      (s) =>
        !(s.by === by && s.state === "waiting" && targetKey(s.target) === key),
    );
    return trim([suggestion, ...rest]);
  });
  return { ok: true, suggestion };
}

/** The owner's Mac decides one waiting suggestion. 404 when it is gone, 409 when someone decided it already. */
export async function decideSuggestion(
  store: Store,
  id: string,
  state: "accepted" | "declined",
  by: string,
  reason: string | null | undefined,
  now: Date = new Date(),
): Result<{ suggestion: Suggestion }> {
  let out: Refusal | Suggestion = { error: "not_found", status: 404 };
  await updateKey(store, SUGGESTIONS_KEY, by, (cur) => {
    const all = suggestionsOf(cur);
    const s = all.find((x) => x.id === id);
    if (!s) {
      out = { error: "not_found", status: 404 };
      return undefined;
    }
    if (s.state !== "waiting") {
      out = { error: "not_waiting", status: 409 };
      return undefined;
    }
    const done: Suggestion = {
      ...s,
      state,
      decidedBy: by,
      decidedAt: now.toISOString(),
      reason: reason?.trim() || null,
    };
    out = done;
    return all.map((x) => (x.id === id ? done : x));
  });
  return "error" in out ? refuse(out) : { ok: true, suggestion: out };
}

/** Its author, while it waits, or the owner's Mac, at any time. */
export async function deleteSuggestion(
  store: Store,
  id: string,
  profile: Profile,
  login: string,
): Result<object> {
  let out: Refusal | null = { error: "not_found", status: 404 };
  await updateKey(store, SUGGESTIONS_KEY, login, (cur) => {
    const all = suggestionsOf(cur);
    const s = all.find((x) => x.id === id);
    if (!s) {
      out = { error: "not_found", status: 404 };
      return undefined;
    }
    if (!canPush(profile) && !(s.by === login && s.state === "waiting")) {
      out = { error: "forbidden", status: 403 };
      return undefined;
    }
    out = null;
    return all.filter((x) => x.id !== id);
  });
  return out ? refuse(out) : { ok: true };
}

export async function listSuggestions(store: Store): Promise<Suggestion[]> {
  return suggestionsOf(await store.get(SUGGESTIONS_KEY));
}
