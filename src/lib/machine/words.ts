// The list of our proper names the Kun desktop app feeds to speech recognition (kun#490): products, people, the clients the caller
// may see, repos, departments. Names only: no phone, email, login, note. Pure builder + a per-repo CRM name cache; the route is thin.
import { DEPARTMENTS, type WordKind, type WordsResponse } from "./contract";
import { canUseCrm, crmConfig, listCrm, scrub, type CrmRepo, type CrmSub } from "./crm";
import { DEPARTMENT_PACKS } from "./profiles.generated";
import type { Profile } from "./profiles";
import type { Fetch } from "./sales";

export const MAX_WORDS = 400;
export const MAX_CLIENTS = 200;
export const MIN_LEN = 2;
export const MAX_LEN = 40;
export const CLIENT_TTL_MS = 10 * 60_000;

/** The products and how an Arabic reader writes them: the app's own table (machine voice/say_names.rs), diacritics left off. */
export const PRODUCTS: { w: string; also: string }[] = [
  { w: "Hogwarts", also: "هوغوارتس" },
  { w: "Mkan", also: "مكان" },
  { w: "Souq", also: "سوق" },
  { w: "Shifa", also: "شفاء" },
  { w: "Kun", also: "كن" },
  { w: "Balqalam", also: "بالقلم" },
  { w: "Databayt", also: "داتا بيت" },
  { w: "Codebase", also: "كود بيس" },
];

/**
 * Clients come from hogwarts only (schools: deals and payments before leads). Mkan is left out on purpose: its tenants are private
 * individuals and a deal's `name` is "<code> · <phone>" (crm.ts header), which is a reference code once the phone is scrubbed.
 */
export const CLIENT_SOURCES: { repo: CrmRepo; subs: CrmSub[] }[] = [{ repo: "hogwarts", subs: ["payments", "deals", "leads"] }];

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** A name fit for a recognizer, or "": parenthetical asides dropped, 2 to 40 characters, no control character, phone, email or link. */
export function cleanName(raw: unknown): string {
  if (typeof raw !== "string" || CONTROL.test(raw)) return "";
  const s = raw.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  if (s.length < MIN_LEN || s.length > MAX_LEN) return "";
  if (/[@/\\]|https?:|www\./i.test(s)) return "";
  if (scrub(s) !== s) return ""; // a phone number or an email rode in the name
  if (/\d{4,}/.test(s)) return "";
  // A test row or a bot's own record is not a name anyone says.
  if (/\p{Extended_Pictographic}/u.test(s) || /\b(?:test|e2e|demo|chatbot)\b/i.test(s)) return "";
  return s;
}

export interface WordsInput {
  profiles: Pick<Profile, "name" | "repos">[];
  clients: string[];
  /** Repo names beyond the profiles' own (the department packs'). */
  repos?: string[];
  now?: Date;
}

/** Priority order, deduped case-insensitively, capped. */
export function buildWords(input: WordsInput): WordsResponse {
  const words: WordsResponse["words"] = [];
  const seen = new Set<string>();
  let clientCount = 0;
  const add = (kind: WordKind, raw: string, also?: string): void => {
    if (words.length >= MAX_WORDS) return;
    if (kind === "client" && clientCount >= MAX_CLIENTS) return;
    const w = cleanName(raw);
    const key = w.toLowerCase();
    if (!w || seen.has(key)) return;
    seen.add(key);
    if (kind === "client") clientCount++;
    const a = also ? cleanName(also) : "";
    words.push(a && a.toLowerCase() !== key ? { w, kind, also: [a] } : { w, kind });
  };
  for (const p of PRODUCTS) add("product", p.w, p.also);
  for (const p of input.profiles) add("person", p.name);
  for (const c of input.clients) add("client", c);
  const repos = new Set([...(input.repos ?? []), ...input.profiles.flatMap((p) => p.repos)]);
  for (const r of [...repos].sort()) add("repo", r);
  for (const d of DEPARTMENTS) add("department", d);
  return { words, at: (input.now ?? new Date()).toISOString() };
}

/** Repo names the department packs list. */
export const packRepos = (): string[] => DEPARTMENT_PACKS.flatMap((p) => [...(p.repos as readonly string[])]);

// ---------------------------------------------------------------------------------------------
// Client names: read from Twenty, kept in this isolate for ten minutes, never logged, never stored
// ---------------------------------------------------------------------------------------------

const cache = new Map<CrmRepo, { at: number; names: string[] }>();
export const forgetClients = (): void => cache.clear();

async function readClients(repo: CrmRepo, subs: CrmSub[], fetchFn: Fetch): Promise<string[]> {
  const cfg = crmConfig(repo);
  const out: string[] = [];
  for (const sub of subs) out.push(...(await listCrm(cfg, repo, sub, undefined, fetchFn)).records.map((r) => r.name));
  return out;
}

/** The client names this person may hear: nothing unless `canUseCrm`; Twenty missing or failing gives what other repos gave (never an error). */
export async function clientNames(profile: Profile, fetchFn: Fetch = fetch, now = Date.now()): Promise<string[]> {
  const out: string[] = [];
  for (const { repo, subs } of CLIENT_SOURCES) {
    if (!canUseCrm(profile, repo)) continue;
    const hit = cache.get(repo);
    if (hit && now - hit.at < CLIENT_TTL_MS) {
      out.push(...hit.names);
      continue;
    }
    try {
      const names = await readClients(repo, subs, fetchFn);
      cache.set(repo, { at: now, names });
      out.push(...names);
    } catch {
      // not configured, rate limited or down: the rest of the list still goes out
    }
  }
  return out;
}

export async function wordsFor(profile: Profile, people: Pick<Profile, "name" | "repos">[], fetchFn: Fetch = fetch): Promise<WordsResponse> {
  return buildWords({ profiles: people, clients: await clientNames(profile, fetchFn), repos: packRepos() });
}
