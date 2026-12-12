// Pure task logic for the machine API: the kun-block parser, label parsing, queue ordering and
// the claim gate. No I/O here — github.ts feeds it, the routes call it, tasks.test.ts pins it.
import {
  DEPARTMENTS,
  DRIVERS,
  GATE_STALE_MS,
  RECEIPT_MARKER,
  readinessSchema,
} from "./contract";
import type {
  ClaimError,
  Department,
  Driver,
  KunBlock,
  Receipt,
  Task,
  TaskStatus,
} from "./contract";

export const ORG = "databayt";

/** `#41`, `hogwarts#41`, `databayt/hogwarts#41` → `databayt/hogwarts#41`; null if malformed. */
export function normalizeRef(ref: string, ownRepo: string): string | null {
  const m = /^(?:(?:databayt\/)?([a-z0-9._-]+))?#(\d+)$/i.exec(ref.trim());
  if (!m) return null;
  return `${ORG}/${(m[1] ?? ownRepo).toLowerCase()}#${m[2]}`;
}

const list = (v: string | undefined): string[] =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/** A real calendar date written YYYY-MM-DD. */
const isIsoDate = (s: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/**
 * `<!-- kun: repos=hogwarts,kun; items=skill:proposal; after=hogwarts#40,#41; driver=codex -->`. Unknown keys and
 * a missing block are ignored; an unknown `driver` is ignored; `after` entries resolve against `ownRepo` and malformed ones drop.
 */
export function parseKunBlock(
  body: string | null | undefined,
  ownRepo: string,
): KunBlock {
  const out: KunBlock = {
    repos: [],
    items: [],
    after: [],
    driver: null,
    film: null,
    formula: null,
    weight: null,
    task: null,
    due: null,
    crm: null,
  };
  const m = /<!--\s*kun:([\s\S]*?)-->/i.exec(body ?? "");
  if (!m) return out;
  const fields: Record<string, string> = {};
  for (const part of m[1].split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    fields[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  out.repos = list(fields.repos);
  out.items = list(fields.items);
  const driver = (fields.driver ?? "").toLowerCase();
  out.driver = (DRIVERS as readonly string[]).includes(driver)
    ? (driver as Driver)
    : null;
  out.film = fields.film || null;
  out.formula = fields.formula || null;
  const w = Number(fields.weight);
  out.weight = fields.weight && Number.isFinite(w) ? w : null;
  out.task = /^[a-z0-9-]+$/.test(fields.task ?? "") ? fields.task : null;
  out.due = isIsoDate(fields.due ?? "") ? fields.due : null;
  out.crm = /^twenty:[a-z][a-zA-Z]*:[0-9a-f-]{8,}$/.test(fields.crm ?? "")
    ? fields.crm
    : null;
  const seen = new Set<string>();
  for (const r of list(fields.after)) {
    const id = normalizeRef(r, ownRepo);
    if (id && !seen.has(id)) {
      seen.add(id);
      out.after.push(id);
    }
  }
  return out;
}

export interface ParsedLabels {
  department: Department | null;
  status: TaskStatus;
  holder: string | null;
  /** `for:<login>` */
  assignee: string | null;
  priority: 0 | 1 | 2 | 3 | null;
  wip: number | null;
  /** `run:auto` */
  auto: boolean;
  /** `rate:<n>`: the points agreed before the work; null when the issue carries no rate. */
  points: number | null;
  /** `data:private`: the run reads private data by id, so it runs on Claude only. */
  private: boolean;
}

export function parseLabels(names: string[]): ParsedLabels {
  const r: ParsedLabels = {
    department: null,
    status: "todo",
    holder: null,
    assignee: null,
    priority: null,
    wip: null,
    auto: false,
    points: null,
    private: false,
  };
  for (const raw of names) {
    const n = raw.trim();
    const lower = n.toLowerCase();
    if (lower.startsWith("dept:")) {
      const d = lower.slice(5) as Department;
      if ((DEPARTMENTS as readonly string[]).includes(d)) r.department = d;
    } else if (lower.startsWith("holder:")) {
      r.holder = lower.slice(7) || null;
    } else if (lower.startsWith("for:")) {
      r.assignee = lower.slice(4) || null;
    } else if (lower === "status:in-progress") {
      r.status = "in-progress";
    } else if (lower === "status:review" && r.status !== "in-progress") {
      r.status = "review";
    } else if (/^p[0-3]$/.test(lower)) {
      r.priority = Number(lower[1]) as 0 | 1 | 2 | 3;
    } else if (lower === "run:auto") {
      r.auto = true;
    } else if (/^wip:\d+$/.test(lower)) {
      r.wip = Number(lower.slice(4));
    } else if (/^rate:\d+(\.\d+)?$/.test(lower)) {
      r.points = Number(lower.slice(5));
    } else if (lower === "data:private") {
      r.private = true;
    }
  }
  return r;
}

/** A task plus the sort key the contract does not expose. */
export type RawTask = Omit<Task, "order"> & {
  sprintDue: string | null;
};

/**
 * The Machine Issues tab shows only issues created on/after this date (Abdout 2026-12-12, kun#376).
 * Mirrors `.claude/engine.json` -> `issues.cutoff` (not imported: the Worker should not bundle the 75 KB
 * engine file); tasks.test.ts fails when the two drift.
 */
export const ISSUES_CUTOFF = "2026-12-12";

/** Rhythm and supervisor issues, not work: `standing` (recurring reviews and the weekly hygiene issue, ensure.mjs / reset.mjs),
 *  `job-health` (supervise.mjs failure issues, engine.json jobs.$supervise.issue_label), plus `supervisor`, `hygiene`, `job-failure`. */
export const NON_WORK_LABELS: readonly string[] = [
  "standing",
  "supervisor",
  "hygiene",
  "job-health",
  "job-failure",
];

/** True when the Issues tab should list this task: created on/after the cutoff and not a standing/supervisor/hygiene issue. */
export function showsOnIssuesTab(
  t: Pick<Task, "createdAt" | "labels">,
  cutoff: string = ISSUES_CUTOFF,
): boolean {
  const created = Date.parse(t.createdAt);
  if (!Number.isFinite(created) || created < Date.parse(`${cutoff}T00:00:00Z`))
    return false;
  return !t.labels.some((l) => NON_WORK_LABELS.includes(l.trim().toLowerCase()));
}

const cmpNullLast = <T>(
  a: T | null,
  b: T | null,
  cmp: (x: T, y: T) => number,
): number => {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return cmp(a, b);
};

/** Queue order: priority (P0 first, none last) → milestone (in a sprint first; the earliest due,
 *  i.e. the current sprint, before later ones) → issue age (oldest first) → id as the stable tiebreak.
 *  `after` does not reorder: a blocked task keeps its place and is refused at claim time. */
export function orderTasks(tasks: RawTask[]): Task[] {
  const sorted = [...tasks].sort((a, b) => {
    const p = cmpNullLast(a.priority, b.priority, (x, y) => x - y);
    if (p) return p;
    const s =
      Number(a.sprint === null) - Number(b.sprint === null) ||
      cmpNullLast(a.sprintDue, b.sprintDue, (x, y) => x.localeCompare(y)) ||
      cmpNullLast(a.sprint, b.sprint, (x, y) => x.localeCompare(y));
    if (s) return s;
    return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
  });
  return sorted.map(({ sprintDue: _d, ...t }, order) => ({
    ...t,
    order,
  }));
}

export interface ClaimInput {
  task: Pick<
    Task,
    "holder" | "status" | "afterOpen" | "department" | "points"
  > & {
    assignee?: string | null;
  };
  login: string;
  departments: readonly Department[];
  /** Tasks this login already holds in-progress (excluding this one). */
  inProgress: number;
  wipLimit: number;
  /** The machine's stored readiness (the heartbeat's `readiness`), for the doctor check. Omit to skip it. */
  readiness?: unknown;
  now?: Date;
}

/**
 * The doctor check shared by task claims and pool claims: a detail string when the machine may not contribute,
 * null when it may. Refused when the last verdict is red (a core step fails; for old Machine builds that send
 * no `level`, any failing verdict), or when a non-green verdict is older than 48 h. An explicit green verdict never
 * goes stale (nothing is missing; the app re-runs the doctor on its own); a legacy verdict without `level` does. Orange (extras missing) is allowed.
 *
 * A machine that never sent a gate (an app from before the doctor, or no readiness yet) is allowed for now,
 * so old app versions are not locked out; tighten this to a refusal once every app reports a gate.
 */
export function doctorRefusal(
  readiness: unknown,
  now = new Date(),
): string | null {
  const parsed = readinessSchema.safeParse(readiness);
  const gate = parsed.success ? parsed.data.gate : undefined;
  if (!gate) return null;
  const red = gate.level ? gate.level === "red" : !gate.pass;
  if (red)
    return `doctor: core steps missing (${gate.failing.join(", ") || "unknown"}) — the minimum shared intelligence is not installed; run the doctor`;
  if (gate.level === "green") return null;
  const at = Date.parse(gate.at);
  if (!Number.isFinite(at) || now.getTime() - at > GATE_STALE_MS)
    return "the doctor has not run in 48 h — open Kun and run the doctor";
  return null;
}

/** The claim gate, in the order a person would explain it. null = allowed. */
export function claimRefusal(
  i: ClaimInput,
): { error: ClaimError; detail: string } | null {
  // A work order made for one person (`for:<login>`) is theirs in any department, and nobody else's.
  if (i.task.assignee && i.task.assignee !== i.login)
    return { error: "held", detail: `this order is for ${i.task.assignee}` };
  if (!i.task.assignee && !i.departments.includes(i.task.department))
    return {
      error: "department",
      detail: `${i.task.department} is not in your profile`,
    };
  if (i.task.holder && i.task.holder !== i.login)
    return { error: "held", detail: `held by ${i.task.holder}` };
  if (i.task.holder === i.login && i.task.status === "in-progress")
    return { error: "held", detail: "you already hold it" };
  if (i.task.status === "review")
    return { error: "held", detail: "already in review" };
  // Work with no agreed rate can never score: the department lead prices it first.
  if (i.task.points == null)
    return {
      error: "unrated",
      detail:
        "This task has no rate yet — ask your department lead to price it (rate:<n>)",
    };
  const doctor = doctorRefusal(i.readiness, i.now);
  if (doctor) return { error: "doctor", detail: doctor };
  if (i.task.afterOpen.length > 0)
    return {
      error: "blocked",
      detail: `waiting on ${i.task.afterOpen.join(", ")}`,
    };
  if (i.inProgress >= i.wipLimit)
    return {
      error: "wip",
      detail: `you hold ${i.inProgress} (limit ${i.wipLimit})`,
    };
  return null;
}

/** The WIP limit: a `wip:<n>` label on any open task the login holds, else 1. */
export function wipLimitFor(heldLabelSets: string[][]): number {
  let limit = 1;
  for (const labels of heldLabelSets) {
    const w = parseLabels(labels).wip;
    if (w !== null && w > limit) limit = w;
  }
  return limit;
}

/** `databayt/<repo>#<n>` → parts, or null. */
export function splitId(id: string): { repo: string; number: number } | null {
  const m = /^databayt\/([a-z0-9._-]+)#(\d+)$/.exec(id);
  return m ? { repo: m[1], number: Number(m[2]) } : null;
}

export function healthOk(health: unknown): boolean | null {
  const items = (
    health as { items?: { ok: boolean; healed: boolean }[] } | null
  )?.items;
  if (!Array.isArray(items)) return null;
  return !items.some((i) => !i.ok && !i.healed);
}

/** Why a receipt is refused, or null. Only the holder of a task may post its receipt. */
export function receiptRefusal(
  task: Pick<Task, "holder" | "status"> | null,
  login: string,
): { error: ClaimError; detail: string } | null {
  if (!task) return { error: "not-found", detail: "no such task" };
  if (task.holder !== login)
    return { error: "held", detail: "you do not hold it" };
  if (task.status === "done")
    return { error: "held", detail: "already closed" };
  return null;
}

const fmtDuration = (ms: number): string => {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
};

/** The hidden line that makes a receipt comment findable by its id (second line, after {@link RECEIPT_MARKER}). */
export const receiptIdMarker = (receiptId: string): string =>
  `<!-- kun:receipt-id:${receiptId} -->`;

/** True when one of the issue's comment bodies is the receipt with this id: a retry must not post it twice. */
export function hasReceiptId(bodies: readonly string[], receiptId: string): boolean {
  const marker = receiptIdMarker(receiptId);
  return bodies.some((b) => b.includes(marker));
}

/** The issue comment a receipt becomes. Starts with the marker; one line per fact. */
export function formatReceipt(r: Receipt, login: string): string {
  const bullets = (v: string[]): string =>
    v.length ? v.map((x) => `- ${x}`).join("\n") : "- none";
  return [
    RECEIPT_MARKER,
    ...(r.receiptId ? [receiptIdMarker(r.receiptId)] : []),
    `### Run receipt — ${login}`,
    "",
    `Driver: ${r.driver} · Model: ${r.model} · Duration: ${fmtDuration(r.durationMs)}`,
    ...(r.formula || r.stage
      ? [
          [
            r.formula ? `Formula: ${r.formula}` : "",
            r.stage ? `Stage: ${r.stage}` : "",
          ]
            .filter(Boolean)
            .join(" · "),
        ]
      : []),
    "",
    "**Summary**",
    r.summary,
    "",
    "**Commits**",
    bullets(r.commits),
    "",
    "**Artifacts**",
    bullets(r.artifacts),
    ...(r.hashes
      ? [
          "",
          "**Hashes (sha256)**",
          bullets(r.artifacts.map((a, i) => `${r.hashes![i]}  ${a}`)),
        ]
      : []),
    ...(r.next ? ["", "**Next**", r.next] : []),
    "",
    "Ready for review (`status:review`). Only the CEO closes.",
  ].join("\n");
}

/** The CDN key for an uploaded file: `work/<film or repo>/<issue number>/<safe name>`; null when the name is empty. */
export function sanitizeFileName(name: string): string | null {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const clean = base
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/^\.+/, "")
    .replace(/\s+/g, " ")
    .trim();
  return clean && clean !== "." && clean !== ".." ? clean : null;
}

export function uploadKey(
  task: Pick<Task, "repo" | "number" | "kun">,
  name: string,
): string | null {
  const file = sanitizeFileName(name);
  if (!file) return null;
  const film = (task.kun.film || task.repo).replace(/[^a-zA-Z0-9._-]/g, "-");
  return `work/${film}/${task.number}/${file}`;
}
