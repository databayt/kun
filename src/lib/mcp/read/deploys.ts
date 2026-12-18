// deploys: the delivery report (GitHub Actions on main and deployments or releases, cached 15 minutes by src/lib/delivery).
// It says whether main is green and how often a repo ships; it is not a Cloudflare deploy log.
import { getDelivery } from "@/lib/delivery";
import type { DeliveryReport } from "@/lib/delivery/types";
import { z } from "zod";
import { textResult } from "../protocol";
import type { Tool } from "../tools";
import { clean } from "../untrusted";

const args = z.object({ repo: z.string().trim().max(60).optional() });

/** One line per repo: main's state and since when, the pass rate, and how many deploys the last 30 days had. */
export function deliveryText(report: DeliveryReport, repo?: string): string {
  const rows = report.repos.filter((r) => !repo || r.repo.toLowerCase() === repo.toLowerCase());
  if (!rows.length) return "No such repo in the delivery report.";
  return rows
    .map((r) => {
      if (r.error) return `- ${clean(r.repo, 30)}: could not be read.`;
      const m = r.main;
      const rate = m.passRate === null ? "" : `, ${Math.round(m.passRate * 100)} percent of runs passed`;
      const ships = r.dora ? `${r.dora.deployments} deploys in ${report.windowDays} days` : "no deploys counted";
      return `- ${clean(r.repo, 30)}: main is ${m.state}${m.since ? ` since ${m.since.slice(0, 10)}` : ""}${rate}; ${ships}.`;
    })
    .join("\n");
}

export const deploys = (load: () => Promise<DeliveryReport> = getDelivery): Tool => ({
  name: "deploys",
  team: true,
  description: "Whether each repo's main is green or red, and how many deploys it had in the last 30 days. Optionally one repo.",
  inputSchema: { type: "object", properties: { repo: { type: "string", description: "A repo name, e.g. hogwarts" } } },
  async run(raw) {
    const a = args.parse(raw);
    return textResult(deliveryText(await load(), a.repo));
  },
});
