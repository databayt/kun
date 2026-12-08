import type { PlanSlot } from "@/components/root/social/plan";

// Planned dates of imported drafts. A content pack plans each post for a day
// and a time in Sudan (Africa/Khartoum, UTC+2, no daylight saving); the
// database stores the instant.

const KHARTOUM_OFFSET_MS = 2 * 3600_000;

/** "2026-12-08" + "20:30" in Africa/Khartoum -> the instant; null when either part is not valid. */
export function parsePlannedFor(date: string, time: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!d || !t) return null;
  const [y, mo, da] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const [h, mi] = [Number(t[1]), Number(t[2])];
  if (h > 23 || mi > 59) return null;
  const wall = Date.UTC(y, mo - 1, da, h, mi);
  const check = new Date(wall);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== da) return null;
  return new Date(wall - KHARTOUM_OFFSET_MS);
}

/** The Khartoum calendar day (YYYY-MM-DD) an instant falls on. */
export function khartoumDay(at: Date): string {
  return new Date(at.getTime() + KHARTOUM_OFFSET_MS).toISOString().slice(0, 10);
}

/** ISO week number of a YYYY-MM-DD day. */
export function isoWeekOf(day: string): number {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dow);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart) / 86400_000 + 1) / 7);
}

/**
 * Dated drafts with no plan slot, as calendar entries. The key is
 * `<brand>#d<id tail>`: it carries a `#` and is unique, and it fails the app's
 * `<brand>#NNN` slot check on purpose — app 0.3.8 shows a Draft button on a
 * `drafted` entry, and a press is then refused locally instead of filing a new
 * ask for a slot that does not exist. `week` is the ISO week of the Khartoum
 * day, `seq` the day count so entries sort by date.
 */
export function datedDraftSlots<S extends string>(
  rows: {
    id: string;
    brand: string;
    brief: string;
    ar: string | null;
    en: string | null;
    feature: string | null;
    plannedFor: Date;
    state: S;
  }[],
): (PlanSlot & { state: S; draftId: string })[] {
  return rows.map((r) => {
    const date = khartoumDay(r.plannedFor);
    const copy = (r.ar || r.en || "").trim();
    return {
      key: `${r.brand}#d${r.id.slice(-6)}`,
      seq: Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400_000),
      week: isoWeekOf(date),
      slot: 1,
      date,
      theme: copy.split("\n")[0].slice(0, 80),
      kind: "post",
      pillar: "",
      feature: r.feature ?? "",
      persona: "",
      angle: r.brief.split("\n")[0].slice(0, 160),
      slotGuide: "",
      state: r.state,
      draftId: r.id,
    };
  });
}


/** A draft's planned instant when it is still ahead of `now`; null when absent, unreadable or past. */
export function futurePlanned(iso: string | null | undefined, now: number = Date.now()): Date | null {
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) || at.getTime() <= now ? null : at;
}

/** The wall clock in Sudan, "HH:mm", for an instant. */
export function khartoumClock(at: Date): string {
  return new Date(at.getTime() + KHARTOUM_OFFSET_MS).toISOString().slice(11, 16);
}
