// crm: the board of one repo's Twenty workspace, counts per stage and a few records. Only for a member whose profile has the sales
// department and the repo (the rule of the machine's own CRM screen). Never a phone, an email or a note.
import { z } from "zod";
import { CRM_REPOS, CRM_SUBS, MAX_RECORDS, canUseCrm, crmConfig, listCrm } from "@/lib/machine/crm";
import type { CrmList } from "@/lib/machine/crm";
import { textResult } from "../protocol";
import type { Tool } from "../tools";
import { clean } from "../untrusted";
import { memberOf } from "./who";

const args = z.object({ repo: z.enum(CRM_REPOS), sub: z.enum(CRM_SUBS), query: z.string().trim().max(60).optional() });
const SHOWN = 10;
const DAY = /\d{4}-\d{2}-\d{2}/;

/** The text of one board: stage counts (50+ when the board holds more than it returned), then at most ten records. */
export function crmText(repo: string, sub: string, list: CrmList): string {
  const counts = new Map<string, number>();
  for (const r of list.records) counts.set(r.stage || "NONE", (counts.get(r.stage || "NONE") ?? 0) + 1);
  const n = list.records.length;
  const total = list.more ? `${MAX_RECORDS}+` : String(n);
  if (!n) return `${repo} ${sub}: nothing found.`;
  const stages = [...counts].map(([s, c]) => `${s.toLowerCase().replace(/_/g, " ")} ${c}`).join(", ");
  const rows = list.records.slice(0, SHOWN).map((r) => {
    const touch = DAY.exec(r.line)?.[0];
    return `- ${clean(r.name, 60) || "unnamed"} · ${r.stage.toLowerCase().replace(/_/g, " ")}${r.owner ? ` · owner ${clean(r.owner, 30)}` : ""}${touch ? ` · last touch ${touch}` : ""}`;
  });
  return [`${repo} ${sub}: ${total} records${list.more ? " (counts are of the first 50)" : ""}. By stage: ${stages}.`, ...rows, ...(n > SHOWN ? [`and ${n - SHOWN} more not listed`] : [])].join("\n");
}

type Lister = typeof listCrm;
export const crm = (list: Lister = listCrm): Tool => ({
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
    return textResult(crmText(a.repo, a.sub, await list(crmConfig(a.repo), a.repo, a.sub, a.query)));
  },
});
