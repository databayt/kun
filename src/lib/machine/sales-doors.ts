// The door ledger (hogwarts#660): which marketing door brings leads, and which leads still wait for an answer.
// Hogwarts keeps it; kun passes on ids, doors and counts only, rebuilt field by field, so a name or a phone can never ride along.
import { z } from "zod";

const DOOR = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const WEEK = /^\d{4}-\d{2}-\d{2}$/;
const LEAD = /^[A-Za-z0-9_-]{1,64}$/;
const COUNTS = ["clicks", "leads", "answered", "notAnswered", "trials", "paid"] as const;

export type DoorWeek = { door: string; week: string } & Record<(typeof COUNTS)[number], number>;
export interface DoorsReport {
  ready: boolean;
  weeks: DoorWeek[];
  open: { id: string; door: string; ageMinutes: number }[];
}

export const doorAnswerSchema = z.object({
  id: z.string().regex(LEAD),
  answeredBy: z.string().trim().min(1).max(60),
  stage: z.enum(["none", "trial", "paid"]).optional(),
});

/** 1 to 26 weeks, as hogwarts allows; anything else is 8. */
export const doorWeeks = (raw: string | null): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 26 ? n : 8;
};

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(rec) : []);
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const isDoor = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && DOOR.test(v);

export function normalizeDoors(raw: unknown): DoorsReport {
  const r = rec(raw);
  if (r.ready !== true) return { ready: false, weeks: [], open: [] };
  return {
    ready: true,
    weeks: rows(r.weeks)
      .filter((w) => isDoor(w.door) && typeof w.week === "string" && WEEK.test(w.week))
      .slice(0, 2000)
      .map((w) => ({
        door: w.door as string,
        week: w.week as string,
        clicks: count(w.clicks),
        leads: count(w.leads),
        answered: count(w.answered),
        notAnswered: count(w.notAnswered),
        trials: count(w.trials),
        paid: count(w.paid),
      })),
    open: rows(r.open)
      .filter((o) => isDoor(o.door) && typeof o.id === "string" && LEAD.test(o.id))
      .slice(0, 200)
      .map((o) => ({ id: o.id as string, door: o.door as string, ageMinutes: count(o.ageMinutes) })),
  };
}
