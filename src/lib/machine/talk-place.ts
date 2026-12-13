/**
 * The voice brain's knowledge for one question, narrowest first (kun#449). What the person has selected in the Kun app
 * — department, repository, sub-department, block — is where the question most likely lives, so the search runs at
 * every level at once: the block, the sub-department, the repository, the department, then the whole company. Hits
 * are kept in that order and labelled with their level, so a wider level only fills in where a narrower one has
 * nothing, and Haiku can tell "this block's doc" from "somewhere in the company".
 */
import { likeEscape, searchChunks } from "@/lib/knowledge/store";
import type { Hit } from "@/lib/knowledge/store";
import { allowedScopes } from "@/lib/mcp/tools";
import type { MachineAuth } from "./auth";
import { scrubSection, unlink } from "./voice-brief";
import type { Place } from "./talk-where";

export { whereLine } from "./talk-where";
export type { Place } from "./talk-where";

export interface Level {
  /** How the level is named to the brain: "block admission", "repo hogwarts", "company". */
  label: string;
  /** Path LIKE patterns, any of which a hit must match; none = the whole company. */
  under: string[];
}

const DOCS = "kun/content/docs";

/** The levels of a place, narrowest first, each with the knowledge paths that belong to it; always ends with "company". */
export function levels(p: Place): Level[] {
  const e = (s: string) => likeEscape(s.toLowerCase());
  const out: Level[] = [];
  if (p.block) {
    const b = e(p.block);
    // A block lives in its repo's code (hogwarts/src/components/.../admission/README.md) and in the docs about it
    // (kun/content/docs/machine/blocks/driver.mdx).
    const inRepo = p.repo ? [`${e(p.repo)}/%/${b}/%`, `${e(p.repo)}/%/${b}.%`] : [`%/${b}/%`];
    out.push({ label: `block ${p.block}`, under: [...inRepo, `${DOCS}/%blocks/${b}.%`, `${DOCS}/%/${b}.%`] });
  }
  if (p.sub) {
    const s = e(p.sub);
    out.push({ label: `sub-department ${p.sub}`, under: [`${DOCS}/${s}.%`, `${DOCS}/${s}/%`, `${DOCS}/%/${s}.%`, `%/departments/%/${s}%`] });
  }
  if (p.repo) {
    const r = e(p.repo);
    out.push({ label: `repo ${p.repo}`, under: [`${r}/%`, `${DOCS}/${r}/%`, `${DOCS}/${r}.%`] });
  }
  if (p.dept) {
    const d = e(p.dept);
    out.push({ label: `department ${p.dept}`, under: [`${DOCS}/${d}.%`, `${DOCS}/${d}/%`, `%/departments/${d}/%`] });
  }
  out.push({ label: "company", under: [] });
  return out;
}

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

/** Most hits handed to the brain, and most from one level. */
const KEEP = 4;
const PER_LEVEL = 2;
const NOTES_CAP = 2_500;

export type Search = (q: { query: string; under: string[]; limit: number }) => Promise<Hit[]>;

/**
 * Merges the levels' hits narrowest first: at most two from a level, four in all, no page twice. The block's own doc
 * leads when a block is selected, even when the question's words are not in it ("what's left here?").
 */
export async function placeNotes(search: Search, text: string, place: Place): Promise<string | null> {
  const query = keywords(text);
  const lv = levels(place);
  const jobs = lv.map((l) => (query ? search({ query, under: l.under, limit: PER_LEVEL }).catch(() => [] as Hit[]) : Promise.resolve([] as Hit[])));
  // The narrowest selection's own page, by its name: what "here" means (a block, else the sub-department, repo, department).
  const name = place.block ?? place.sub ?? place.repo ?? place.dept;
  const own = name ? search({ query: name, under: lv[0].under, limit: 1 }).catch(() => [] as Hit[]) : Promise.resolve([] as Hit[]);
  const [ownHits, ...found] = await Promise.all([own, ...jobs]);
  const seen = new Set<string>();
  const kept: string[] = [];
  const take = (label: string, hits: Hit[], max: number) => {
    let n = 0;
    for (const h of hits) {
      const key = `${h.path}#${h.heading}`;
      if (kept.length >= KEEP || n >= max || seen.has(key)) continue;
      seen.add(key);
      const block = scrubSection(`[${label}] ${h.title}${h.heading ? ` — ${h.heading}` : ""}: ${unlink(h.excerpt).replace(/\s+/g, " ")}`);
      if (!block) continue;
      kept.push(block);
      n++;
    }
  };
  if (name) take(`${lv[0].label}, what it is`, ownHits, 1);
  lv.forEach((l, i) => take(l.label, found[i], PER_LEVEL));
  let out = kept.join("\n");
  while (new TextEncoder().encode(out).length > NOTES_CAP && kept.length > 1) {
    kept.pop();
    out = kept.join("\n");
  }
  return out.trim() ? out.slice(0, NOTES_CAP) : null;
}

/** The real search, within the person's scopes. */
export function questionNotes(auth: MachineAuth, text: string, place: Place): Promise<string | null> {
  const scopes = allowedScopes({ kind: "member", auth });
  return placeNotes((q) => searchChunks({ ...q, scopes }), text, place);
}
