// hogwarts_price: what a school pays, worked out here and not by the model. Public price, decided by the founder:
// D-20261221-pricing-no-minimum (24 SAR a student a year, from the first student) and D-20261129-pricing-minimum-quarters (four instalments on the last day of four
// consecutive months: not one every three months).
import { z } from "zod";
import markets from "../../../../content/media/markets.json";
import { textResult } from "../protocol";
import type { Tool } from "../tools";
import { memberOf } from "./who";

export const RATE_SAR = markets.sa.price;
/** Above this the same rate goes under the school's own contract. */
export const OWN_CONTRACT = 1_000;

const num = (n: number) => n.toLocaleString("en-US");
export const annualSar = (students: number): number => students * RATE_SAR;

export function priceText(students?: number): string {
  const rule = `Hogwarts (Balqalam) costs ${RATE_SAR} SAR per student a year, from the first student, with no minimum. The first month is free. It is paid in four equal instalments, at the end of four months in a row.`;
  if (!students) return rule;
  const year = annualSar(students);
  return [
    `${num(students)} ${students === 1 ? "student" : "students"}: ${num(year)} SAR a year, ${num(year / 4)} SAR per instalment.`,
    rule,
    ...(students > OWN_CONTRACT ? ["Above 1,000 students the same rate goes under the school's own contract."] : []),
  ].join("\n");
}

const args = z.object({ students: z.preprocess((v) => (v === null || v === "" ? undefined : v), z.coerce.number().int().min(1).max(100_000).optional()) });

export const price: Tool = {
  name: "hogwarts_price",
  team: true,
  description: "The approved Hogwarts (Balqalam) price for a school, worked out for a number of students. Never a discount.",
  inputSchema: { type: "object", properties: { students: { type: "integer", description: "How many students the school has" } } },
  async run(raw, p) {
    memberOf(p);
    return textResult(priceText(args.parse(raw).students));
  },
};
