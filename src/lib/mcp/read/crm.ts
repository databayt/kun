// crm: the board of one repo's Twenty workspace, counts per stage and a few records. Only for a member whose profile has the sales
// department and the repo (the rule of the machine's own CRM screen). Never a phone, an email or a note.
import { z } from "zod";
import { CRM_REPOS, CRM_SUBS, MAX_RECORDS, canUseCrm, countCrm, crmConfig, listCrm } from "@/lib/machine/crm";
import type { CrmList } from "@/lib/machine/crm";
import { textResult } from "../protocol";
import type { Tool } from "../tools";
import { clean } from "../untrusted";
import { memberOf } from "./who";

const args = z.object({ repo: z.enum(CRM_REPOS), sub: z.enum(CRM_SUBS), query: z.preprocess((v) => (v === null || v === "" ? undefined : v), z.string().trim().max(60).optional()) });
const SHOWN = 10;
const DAY = /\d{4}-\d{2}-\d{2}/;

const plain = (stage: string) => (stage || "no stage").toLowerCase().replace(/_/g, " ");

/** The text of one board: the exact total and each stage's, then at most ten records. A search counts only what it found, and says when it stopped. */
export function crmText(repo: string, sub: string, list: CrmList, stages: { stage: string; count: number }[] | null): string {
  const n = list.records.length;
  const head = stages
    ? `${repo} ${sub}: ${stages.reduce((t, s) => t + s.count, 0)} in all. By stage: ${stages.map((s) => `${plain(s.stage)} ${s.count}`).join(", ")}. These counts are exact.`
    : `${repo} ${sub}: ${list.more ? `more than ${MAX_RECORDS}` : n} match the search.`;
  const rows = list.records.slice(0, SHOWN).map((r) => {
    const touch = DAY.exec(r.line)?.[0];
    return `- ${clean(r.name, 60) || "unnamed"} · ${plain(r.stage)}${r.owner ? ` · owner ${clean(r.owner, 30)}` : ""}${touch ? ` · last touch ${touch}` : ""}`;
  });
  return [head, ...(rows.length ? ["The latest touched:", ...rows] : [])].join("\n");
}

type Lister = typeof listCrm;
type Counter = typeof countCrm;
export const crm = (list: Lister = listCrm, count: Counter = countCrm): Tool => ({
  name: "crm",
  team: true,
  description: "Sales board of one workspace (hogwarts, mkan or kun): leads, deals or payments. Counts per stage and up to 10 records with stage and owner. Needs the sales department.",
  inputSchema: {
    type: "object",
    properties: { repo: { type: "string", enum: [...CRM_REPOS] }, sub: { type: "string", enum: [...CRM_SUBS] }, query: { type: "string", description: "Part of a name" } },
    required: ["repo", "sub"],
  },
  async run(raw, p) {
    const a = args.parse(raw);
    const auth = memberOf(p);
    if (!canUseCrm(auth.profile, a.repo)) return textResult(`Not allowed: your profile has no access to the ${a.repo} CRM.`, true);
    const cfg = crmConfig(a.repo);
    const [found, stages] = await Promise.all([list(cfg, a.repo, a.sub, a.query), a.query ? null : count(cfg, a.repo, a.sub)]);
    return textResult(crmText(a.repo, a.sub, found, stages));
  },
});
