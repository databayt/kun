// Pure delivery math: no fetch, no clock. Every function takes `now`.
import type { Dora, MainVerdict, PullStats } from "./types";

export interface RunInput {
  status: string; // "completed" | "in_progress" | "queued" | ...
  conclusion: string | null;
  createdAt: string;
  updatedAt: string;
  url: string;
}
export interface PullInput {
  createdAt: string;
  mergedAt: string | null; // null: still open
  additions: number;
  deletions: number;
  labels: string[];
}
export interface DeploymentInput {
  createdAt: string;
  sha: string;
  state: string; // latest status: success, failure, error, ...
  kind: "normal" | "hotfix" | "rollback";
  commitDates?: string[];
}
export interface TierLabels {
  ship: string;
  show: string;
  ask: string;
}

const HOUR = 3_600_000;
const MINUTE = 60_000;
const DAY = 24 * HOUR;

const t = (iso: string): number => new Date(iso).getTime();
const round = (n: number, d: number): number => {
  const k = 10 ** d;
  return Math.round(n * k) / k;
};
export const windowStart = (now: Date, windowDays: number): number =>
  now.getTime() - windowDays * DAY;

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const FAILED = new Set(["failure", "timed_out", "startup_failure"]);

export function emptyMain(workflow: string | null): MainVerdict {
  return {
    workflow,
    state: "none",
    since: null,
    url: null,
    runs: 0,
    passed: 0,
    passRate: null,
    hoursRed: 0,
  };
}

export function mainVerdict(
  runs: RunInput[],
  workflow: string | null,
  now: Date,
  windowDays: number,
): MainVerdict {
  const start = windowStart(now, windowDays);
  // Cancelled and skipped runs count nowhere.
  const live = runs
    .filter(
      (r) =>
        r.status !== "completed" ||
        r.conclusion === "success" ||
        FAILED.has(r.conclusion ?? ""),
    )
    .sort((a, b) => t(a.createdAt) - t(b.createdAt));
  if (live.length === 0) return emptyMain(workflow);
  const done = live.filter((r) => r.status === "completed");
  const newest = live[live.length - 1];
  const out = emptyMain(workflow);
  out.url = newest.url;

  const inWindow = done.filter((r) => t(r.createdAt) >= start);
  out.runs = inWindow.length;
  out.passed = inWindow.filter((r) => r.conclusion === "success").length;
  out.passRate = out.runs ? round(out.passed / out.runs, 3) : null;

  if (done.length > 0) {
    const last = done[done.length - 1];
    const ok = last.conclusion === "success";
    let i = done.length - 1;
    while (i > 0 && (done[i - 1].conclusion === "success") === ok) i--;
    out.since = done[i].createdAt;
    out.state = ok ? "green" : "red";
  }
  if (newest.status !== "completed") out.state = "running";

  let red = 0;
  for (let i = 0; i < done.length; i++) {
    if (done[i].conclusion === "success") continue;
    const from = Math.max(t(done[i].updatedAt), start);
    const until = Math.min(
      i + 1 < done.length ? t(done[i + 1].updatedAt) : now.getTime(),
      now.getTime(),
    );
    if (until > from) red += until - from;
  }
  out.hoursRed = round(red / HOUR, 1);
  return out;
}

export function emptyPulls(): PullStats {
  return {
    merged: 0,
    medianLines: null,
    over400: null,
    medianOpenToMergeMinutes: null,
    open: 0,
    oldestOpenHours: null,
    tiers: { ship: 0, show: 0, ask: 0, none: 0 },
  };
}

export function pullStats(
  pulls: PullInput[],
  now: Date,
  windowDays: number,
  softLines: number,
  labels: TierLabels,
): PullStats {
  const start = windowStart(now, windowDays);
  const merged = pulls.filter(
    (p) =>
      p.mergedAt !== null &&
      t(p.mergedAt) >= start &&
      t(p.mergedAt) <= now.getTime(),
  );
  const open = pulls.filter((p) => p.mergedAt === null);
  const out = emptyPulls();
  out.merged = merged.length;
  out.open = open.length;
  const lines = merged.map((p) => p.additions + p.deletions);
  out.medianLines = median(lines);
  out.over400 = lines.length
    ? round(lines.filter((n) => n > softLines).length / lines.length, 3)
    : null;
  const m = median(
    merged.map((p) => (t(p.mergedAt as string) - t(p.createdAt)) / MINUTE),
  );
  out.medianOpenToMergeMinutes = m === null ? null : round(m, 1);
  if (open.length)
    out.oldestOpenHours = round(
      Math.max(...open.map((p) => now.getTime() - t(p.createdAt))) / HOUR,
      1,
    );
  for (const p of merged) {
    // Most restrictive label wins when a pull carries several.
    if (p.labels.includes(labels.ask)) out.tiers.ask++;
    else if (p.labels.includes(labels.show)) out.tiers.show++;
    else if (p.labels.includes(labels.ship)) out.tiers.ship++;
    else out.tiers.none++;
  }
  return out;
}

export function doraStats(
  deployments: DeploymentInput[],
  source: Dora["source"],
  now: Date,
  windowDays: number,
): Dora | null {
  const start = windowStart(now, windowDays);
  const ds = deployments
    .filter((d) => t(d.createdAt) >= start && t(d.createdAt) <= now.getTime())
    .sort((a, b) => t(a.createdAt) - t(b.createdAt));
  if (ds.length === 0) return null;

  const failed = new Set<number>();
  const recovery: number[] = [];
  ds.forEach((d, i) => {
    if (d.state === "failure" || d.state === "error") failed.add(i);
    if (d.kind !== "normal" && i > 0) {
      failed.add(i - 1);
      recovery.push((t(d.createdAt) - t(ds[i - 1].createdAt)) / HOUR);
    }
  });
  const rework = ds.filter((d) => d.kind !== "normal").length;
  const lead = ds.flatMap((d) =>
    (d.commitDates ?? []).map((c) => (t(d.createdAt) - t(c)) / HOUR),
  );
  const leadMedian = median(lead);
  const recMedian = median(recovery);
  // A release carries no signal that it failed or was a hotfix: those three are unknown, not zero.
  const known = source === "deployments";
  return {
    source,
    deployments: ds.length,
    perWeek: round(ds.length / (windowDays / 7), 2),
    leadTimeHoursMedian: leadMedian === null ? null : round(leadMedian, 1),
    changeFailRate: known ? round(failed.size / ds.length, 3) : null,
    recoveryHoursMedian: !known || recMedian === null ? null : round(recMedian, 1),
    reworkRate: known ? round(rework / ds.length, 3) : null,
  };
}
