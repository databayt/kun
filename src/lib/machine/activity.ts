// Desktop-app adoption, as numbers. Each heartbeat upserts a MachineDay row (login, UTC day); the team route
// reads the last 30 days in one query and counts here. Pure: no database, no clock of its own.

export const ACTIVITY_DAYS = 30;

/** The UTC calendar day of a moment: "2026-12-03". */
export const dayKey = (at: Date): string => at.toISOString().slice(0, 10);

/** The last `n` UTC days ending at (and including) `now`, newest first. */
export function lastDays(now: Date, n: number = ACTIVITY_DAYS): string[] {
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: n }, (_, i) => dayKey(new Date(base - i * 86_400_000)));
}

export interface ActiveDays {
  activeDays7: number;
  activeDays30: number;
}

/**
 * Count each login's active days. `days` is newest first (as {@link lastDays}) and `sets[i]` holds the logins
 * active on `days[i]` (null/undefined = no set that day). One pass; a login counts at most once per day.
 */
export function countActiveDays(
  days: readonly string[],
  sets: readonly (readonly string[] | null | undefined)[],
): Map<string, ActiveDays> {
  const out = new Map<string, ActiveDays>();
  sets.forEach((members, i) => {
    if (!members || i >= days.length) return;
    for (const login of new Set(members)) {
      const cur = out.get(login) ?? { activeDays7: 0, activeDays30: 0 };
      cur.activeDays30 += 1;
      if (i < 7) cur.activeDays7 += 1;
      out.set(login, cur);
    }
  });
  return out;
}

/** The per-day login sets {@link countActiveDays} wants, from MachineDay rows. */
export function setsFromRows(days: readonly string[], rows: readonly { login: string; day: string }[]): string[][] {
  const at = new Map(days.map((d, i) => [d, i]));
  const sets: string[][] = days.map(() => []);
  for (const r of rows) {
    const i = at.get(r.day);
    if (i !== undefined) sets[i].push(r.login);
  }
  return sets;
}
