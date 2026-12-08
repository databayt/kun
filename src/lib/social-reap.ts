// Recovery for variants stranded in `publishing`.
//
// Both the approval POST and the drain claim `pending/scheduled → publishing`
// BEFORE delivering; a function killed between the claim and the terminal
// write (timeout, OOM, deploy) leaves the row in a state nothing reads. The
// drain reaps those rows on every run.
//
// Why `updatedAt` is the claim time: the only writes that ever touch a
// `publishing` row are the claim (which set the status) and the terminal
// write (which leaves it), and metrics writes touch only `published` rows —
// so for any row STILL in `publishing`, the claim was the last write. Prisma
// maintains @updatedAt on update and updateMany alike, and every writer goes
// through Prisma. No extra column needed on the shared DB.
//
// Residual risk, accepted: a reaped row whose delivery actually landed but
// whose terminal write was lost will republish (once per remaining attempt;
// the approval lane additionally needs a human to press the button again).
// Persisting externalId between deliver and terminal write cannot close that
// window — the crash can precede any write. The threshold guarantees we only
// ever reap dead functions: routes cap at maxDuration 60s, and 30 minutes is
// a 30x margin over that.

/** A publishing row older than this is abandoned, never in-flight. */
export const REAP_AFTER_MS = 30 * 60_000;

export type ReapDecision =
  /** Approval lane — the 12h link is still valid and can be pressed again. */
  | { status: "pending" }
  /** Drain lane with retry budget left — next drain run is the backoff. */
  | { status: "scheduled"; scheduledFor: Date }
  /** Drain lane, budget exhausted. */
  | { status: "failed" };

// Lane discrimination rides on scheduledFor: approval-lane rows are created
// `pending` without one (cron + stageForReview), drain-lane rows are created
// `scheduled` and always carry one. Attempts were already incremented at
// claim time, so the reaper never spends another.
export function reapDecision(
  row: { scheduledFor: Date | null; attempts: number },
  now: Date,
  maxAttempts: number,
): ReapDecision {
  if (row.scheduledFor === null) return { status: "pending" };
  if (row.attempts >= maxAttempts) return { status: "failed" };
  return { status: "scheduled", scheduledFor: now };
}

// ——— A video whose send got no answer ———
//
// Facebook pulls the whole file before it replies, and the call gives up at
// 25 s. A timeout or a dropped connection therefore does NOT mean the video
// was not posted; only a Graph error REPLY does. Such a row (and a reaped
// video row, whose function died mid-send) is not retried blind: the drain
// looks on the Page for a video made since the attempt began whose description
// equals the caption, and only a definite "absent" allows another send.

/**
 * How long after the attempt began before "not on the Page" counts as
 * absent. Facebook accepts the upload, downloads `file_url` and encodes it
 * before the video lists on the Page's videos edge; for a short clip that is
 * minutes, and the 25 s window we waited is only the download. Ten minutes is
 * a generous margin for the clips the packs carry, and still short of the
 * drain's 25-minute second backoff, so the cost of waiting is one drain pass.
 */
export const VIDEO_SETTLE_MS = 10 * 60_000;

const MARK = /^unknown: video sent at (\S+)/;

/** The `result` of a video row awaiting its Page check; remembers when the attempt began. */
export function unknownMark(startedAtMs: number, note: string): string {
  return `unknown: video sent at ${new Date(startedAtMs).toISOString()} — ${note}`;
}

/** When the unclear attempt began, or null when the row carries no mark. */
export function parseUnknownMark(result: string | null | undefined): number | null {
  const m = MARK.exec(result ?? "");
  const at = m ? new Date(m[1]).getTime() : NaN;
  return Number.isNaN(at) ? null : at;
}

export type VideoCheckDecision =
  | { action: "published"; id: string }
  | { action: "retry" }
  | { action: "wait"; until: Date }
  | { action: "manual"; reason: string };

export function videoCheckDecision(
  lookup:
    | { status: "found"; id: string }
    | { status: "absent" }
    | { status: "ambiguous"; reason: string }
    | { status: "error"; reason: string },
  startedAtMs: number,
  nowMs: number,
): VideoCheckDecision {
  if (lookup.status === "found") return { action: "published", id: lookup.id };
  if (lookup.status === "absent") {
    const settled = startedAtMs + VIDEO_SETTLE_MS;
    return nowMs >= settled
      ? { action: "retry" }
      : { action: "wait", until: new Date(settled) };
  }
  return {
    action: "manual",
    reason: `${lookup.status === "ambiguous" ? "unclear" : "lookup failed"} (${lookup.reason})`,
  };
}
