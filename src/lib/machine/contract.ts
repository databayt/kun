/**
 * Mirrored in databayt/machine src/lib/contract.ts — change both together.
 *
 * The machine ↔ kun.databayt.org contract — one source for the server (`src/app/api/machine/*`), the
 * menu UI and the Rust `network`/`tasks` features (which mirror these shapes with serde; keep them in
 * step). Machines never talk to each other: every machine talks to kun.databayt.org and GitHub
 * (content/docs/interconnection.mdx). Every call carries `Authorization: Bearer <machine token>`; the
 * token belongs to one kun login (machines/<login>.json), and the server answers only for that login.
 *
 * A task is a GitHub issue in a databayt repo with a `dept:<department>` label, the sprint as its
 * milestone, a `P0`–`P3` priority label, and an optional kun block in its body:
 *   <!-- kun: repos=hogwarts,kun; items=skill:proposal,skill:pricing; after=hogwarts#40,#41; driver=claude -->
 * Who holds a task is the `holder:<login>` label (works for people with no GitHub account); its state
 * is `status:in-progress` / `status:review`, and closed = done (only the CEO closes). There are no
 * pull requests: review = `status:review` plus a run-receipt comment (`<!-- kun:receipt -->`).
 * A `run:auto` label opts a task into automatic pickup on a machine that enabled `autoRun`.
 *
 * Readiness: `.claude/machine/readiness.json` is the catalog of steps that take a computer from org
 * join to fully configured; `.claude/scripts/kun-ready` probes it. The heartbeat carries the summary
 * (`readiness`) so the /machines fleet page can show who is where. The machine repo's
 * src/lib/contract.ts mirrors this file, including `readiness`.
 */
import media from "./media-models.json";
import { z } from "zod";

/** The eight departments, in menu order. */
export const DEPARTMENTS = [
  "tech",
  "business",
  "sales",
  "marketing",
  "video",
  "image",
  "support",
  "rnd",
] as const;
export type Department = (typeof DEPARTMENTS)[number];

/** Sub-departments: each sits under one of the eight (the first line). An issue carries `dept:<parent>` plus `sub:<name>`; a sub lead accepts that sub only. Source: kun departments/<parent>/pack.json → subs. */
export const SUBDEPARTMENTS = {
  web: "tech",
  mobile: "tech",
  infra: "tech",
  vision: "business",
  coordination: "business",
  leads: "sales",
  outreach: "sales",
  chat: "sales",
  deals: "sales",
  payments: "sales",
  social: "marketing",
  content: "marketing",
  brand: "marketing",
  campaigns: "marketing",
  analytics: "marketing",
  relations: "marketing",
  production: "video",
  voiceover: "video",
  edit: "video",
  capture: "video",
  graphics: "image",
  screenshots: "image",
  desk: "support",
  incidents: "support",
  research: "rnd",
  benchmark: "rnd",
} as const satisfies Record<string, Department>;
export type SubDepartment = keyof typeof SUBDEPARTMENTS;

/** Repos whose issues are private, so a receipt there may carry private text. Mirrors .claude/engine.json → dispatch.private_repo. */
export const PRIVATE_REPOS: readonly string[] = ["ops"];

export const API_BASE_DEFAULT = "https://kun.databayt.org";

// ---- tasks ---------------------------------------------------------------------------------------

export type TaskStatus = "todo" | "in-progress" | "review" | "done";

/** The agent CLIs a task may name with `driver=`. */
export const DRIVERS = [
  "claude",
  "codex",
  "opencode",
  "agy",
  "hermes",
] as const;
export type Driver = (typeof DRIVERS)[number];

/** The parsed kun block. Ids are `databayt/<repo>#<n>`; a bare `#41` means the task's own repo. */
export interface KunBlock {
  repos: string[];
  items: string[];
  after: string[];
  /** `driver=` — null when absent or unknown (the machine profile default applies). */
  driver: Driver | null;
  /** `film=<produce project id>` — the film a work order belongs to; null when absent. */
  film: string | null;
  /** `formula=<station formula id>` — the formula the order was filled from; null when absent. */
  formula: string | null;
  /** `weight=<n>` — the formula's weight; null when absent or not a number. */
  weight: number | null;
  /** `task=` — the sprint task id (`[a-z0-9-]+`); null when absent or malformed. */
  task: string | null;
  /** `due=` — an ISO date YYYY-MM-DD; null when absent or malformed. */
  due: string | null;
  /** `crm=` — `twenty:<type>:<id>` CRM record; null when absent or malformed. */
  crm: string | null;
}

export interface Task {
  /** `databayt/<repo>#<number>` */
  id: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  department: Department;
  status: TaskStatus;
  /** kun login from the `holder:<login>` label, or null. */
  holder: string | null;
  /** kun login from the `for:<login>` label (a work order made for one person), or null. */
  assignee: string | null;
  priority: 0 | 1 | 2 | 3 | null;
  /** Milestone title, or null when the task is not in a sprint. */
  sprint: string | null;
  /** 0-based position in the queue: priority (P0 first) → sprint (current first) → age (oldest first). */
  order: number;
  /** The `run:auto` label: eligible for opt-in automatic pickup. */
  auto: boolean;
  /** The `rate:<n>` label: the points agreed before the work started; null without one. */
  points: number | null;
  /** The `data:private` label: the run reads private data by id and runs on Claude only. */
  private: boolean;
  kun: KunBlock;
  /** The `after` ids that are still open (computed by the server). Non-empty = blocked. */
  afterOpen: string[];
  body: string;
  updatedAt: string;
  /** GitHub `created_at` of the issue (ISO). The Issues tab cutoff reads it; the queue age tiebreak too. */
  createdAt: string;
  /** Every GitHub label on the issue, verbatim. */
  labels: string[];
}

export interface Sprint {
  title: string;
  goal: string | null;
  endsAt: string | null;
  /** The sprint number from departments/sprint.json; null on the milestone fallback. */
  number: number | null;
  /** ISO start date; null on the milestone fallback. */
  start: string | null;
  /** The per-product goals of the sprint, both languages; empty on the milestone fallback. */
  goals: { id: string; en: string; ar: string }[];
}

/** GET /api/machine/tasks?department=<d> */
export interface TasksResponse {
  sprint: Sprint | null;
  /** Tasks held by or queued for this login in the department, in queue order. */
  mine: Task[];
  /** Every open task of the department (anyone's), in queue order. */
  board: Task[];
  /** How many tasks this login holds in-progress across all departments (the WIP check). */
  inProgress: number;
  /** 1 unless the CEO set a `wip:<n>` label on the login's open task. */
  wipLimit: number;
}

export const taskIdSchema = z.string().regex(/^databayt\/[a-z0-9._-]+#\d+$/);

/** POST /api/machine/claim · /release */
export const claimSchema = z.object({ id: taskIdSchema });
/** POST /api/machine/done */
export const doneSchema = z.object({
  id: taskIdSchema,
  summary: z.string().trim().min(1).max(4000),
});

/** The marker every run-receipt comment starts with. */
export const RECEIPT_MARKER = "<!-- kun:receipt -->";

/** POST /api/machine/receipt — only the holder may post it; it also sets `status:review`. */
export const receiptSchema = z
  .object({
    id: taskIdSchema,
    driver: z.enum(DRIVERS),
    model: z.string().trim().min(1).max(100),
    durationMs: z
      .number()
      .int()
      .min(0)
      .max(7 * 24 * 3600 * 1000),
    commits: z.array(z.string().trim().min(1).max(200)).max(100),
    artifacts: z.array(z.string().trim().min(1).max(500)).max(100),
    summary: z.string().trim().min(1).max(4000),
    next: z.string().trim().min(1).max(1000).optional(),
    /**
     * A stable id the machine makes once per receipt and keeps in its outbox: a retry after a timeout carries the
     * same one, so the server posts the comment only once ({@link receiptIdMarker}).
     */
    receiptId: z
      .string()
      .regex(/^[0-9a-zA-Z-]{8,64}$/)
      .optional(),
    /** The station formula the order came from (kun block `formula=`). */
    formula: z.string().trim().min(1).max(100).optional(),
    /** The film stage the deliverable belongs to (e.g. `visual`). */
    stage: z.string().trim().min(1).max(40).optional(),
    /** sha256 hex of each artifact, same order and length as `artifacts` when present. */
    hashes: z
      .array(z.string().regex(/^[0-9a-f]{64}$/))
      .max(100)
      .optional(),
  })
  .refine((r) => !r.hashes || r.hashes.length === r.artifacts.length, {
    message: "hashes must match artifacts one to one",
    path: ["hashes"],
  });
export type Receipt = z.infer<typeof receiptSchema>;

// ---- uploads -------------------------------------------------------------------------------------

export const UPLOAD_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/** POST /api/machine/upload — presigned PUT links for `work/<film>/<issue>/<file>`; only the holder may ask. */
export const uploadSchema = z.object({
  id: taskIdSchema,
  files: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        size: z.number().int().min(0).max(UPLOAD_MAX_BYTES),
        contentType: z.string().trim().min(1).max(120),
      }),
    )
    .min(1)
    .max(20),
});
export type UploadRequest = z.infer<typeof uploadSchema>;

export interface UploadResponse {
  uploads: {
    name: string;
    key: string;
    putUrl: string;
    publicUrl: string;
    contentType: string;
  }[];
}

export interface TaskComment {
  author: string;
  body: string;
  createdAt: string;
  /** True when the body starts with {@link RECEIPT_MARKER}. */
  receipt: boolean;
}

/** GET /api/machine/task?id=<id> — the context pack: body plus the last 5 comments (receipts marked). */
export interface TaskDetailResponse {
  task: Task;
  comments: TaskComment[];
}

/** Claim refusals (HTTP 409 `{ error }`). */
export type ClaimError =
  | "held"
  | "wip"
  | "blocked"
  | "not-found"
  | "department"
  | "doctor"
  /** No `rate:<n>` label: work that was never priced can never score. */
  | "unrated";

export type ClaimResponse =
  { ok: true; task: Task } | { ok: false; error: ClaimError; detail?: string };

// ---- health + heartbeat ---------------------------------------------------------------------------

export interface HealthItem {
  /** e.g. "driver", "catalog", "repo:hogwarts", "workspace", "disk", "kun" */
  key: string;
  ok: boolean;
  detail: string;
  /** True when the machine fixed it itself on this check. */
  healed: boolean;
}

export interface HealthReport {
  checkedAt: string;
  items: HealthItem[];
}

export interface LocalRepo {
  name: string;
  mode: "keep" | "sprint";
  branch: string;
  behind: number;
  ahead: number;
  dirty: boolean;
}

/**
 * The doctor's verdict (`kun-ready --gate`): the catalog steps flagged `gate` that apply to the machine's
 * departments. `at` is when the machine computed it; a verdict older than {@link GATE_STALE_MS} no longer counts.
 */
export const gateSchema = z.object({
  /**
   * May contribute: no core step fails (level is not "red"). Orange (only extras missing) is still `pass: true`.
   * Old Machine builds send only this, with `pass: false` meaning any gate step failed.
   */
  pass: z.boolean(),
  /** green = all pass · orange = only extras fail (contribute, warned) · red = a core step fails (blocked). */
  level: z.enum(["green", "orange", "red"]).optional(),
  /** Ids of the gate steps that fail (core and extra). */
  failing: z.array(z.string().max(80)).max(200),
  /** ISO time the machine evaluated the gate. */
  at: z.string().max(40),
});
export type Gate = z.infer<typeof gateSchema>;

/** A gate verdict older than this is refused like a failing one: the machine must re-run the doctor. */
export const GATE_STALE_MS = 48 * 60 * 60 * 1000;

/** The readiness summary a machine computes from the catalog (`kun-ready --all`). */
export const readinessSchema = z.object({
  /** 0–100: passing steps over applicable steps. */
  percent: z.number().min(0).max(100),
  /** Ids of the catalog steps that currently fail (skips are not failures). */
  failing: z.array(z.string().max(80)).max(200),
  /** `version` of the readiness.json the machine evaluated. */
  catalogVersion: z.number().int().min(0),
  /**
   * The doctor verdict. Optional: apps from before the doctor omit it, and are allowed to claim for now
   * (so an old app is not locked out); a present-and-failing or stale gate refuses claims with `doctor`.
   */
  gate: gateSchema.optional(),
});
export type Readiness = z.infer<typeof readinessSchema>;

/** What a machine can lend. Every field is optional so older apps and failed reads still send. Bytes are bytes. */
export const resourcesSchema = z.object({
  cpu: z
    .object({
      model: z.string().max(120),
      cores: z.number().int().min(0).max(1024),
    })
    .optional(),
  ramTotal: z.number().min(0).optional(),
  ramFree: z.number().min(0).optional(),
  gpu: z
    .array(
      z.object({
        name: z.string().max(120),
        cores: z.number().int().min(0).optional(),
        vramBytes: z.number().min(0).optional(),
      }),
    )
    .max(8)
    .optional(),
  diskFree: z.number().min(0).optional(),
  drive: z
    .object({
      installed: z.boolean(),
      account: z.string().max(120).optional(),
      usedBytes: z.number().min(0).optional(),
    })
    .optional(),
  internet: z
    .object({
      online: z.boolean(),
      latencyMs: z.number().min(0).optional(),
      mbpsDown: z.number().min(0).optional(),
      measuredAt: z.string().max(40).optional(),
    })
    .optional(),
  power: z
    .object({
      onAc: z.boolean(),
      batteryPercent: z.number().min(0).max(100).optional(),
    })
    .optional(),
  idleSecs: z.number().min(0).optional(),
});
export type Resources = z.infer<typeof resourcesSchema>;

/** The pool job kinds a donor may accept: fixed templates only, never a Claude run. */
export const POOL_KINDS = [
  "transcribe",
  "render",
  "encode",
  "stt.vibevoice",
] as const;
export type PoolKind = (typeof POOL_KINDS)[number];
export const poolKindSchema = z.enum(POOL_KINDS);

/** The machine's pool opt-in: off by default; `idleMinutes` of no input before it may claim. */
export const shareSchema = z.object({
  enabled: z.boolean(),
  kinds: z.array(poolKindSchema).max(POOL_KINDS.length),
  idleMinutes: z.number().int().min(1).max(1440),
});
export type Share = z.infer<typeof shareSchema>;

/** POST /api/machine/heartbeat */
export const UPDATE_STATES = [
  "up-to-date",
  "available",
  "staged",
  "failed",
  "unknown",
] as const;

export const heartbeatSchema = z.object({
  appVersion: z.string().max(40),
  /** Optional: apps older than machine#143 do not send it. */
  updateState: z.enum(UPDATE_STATES).optional(),
  updateError: z.string().max(200).nullish(),
  os: z.string().max(40),
  health: z.object({
    checkedAt: z.string(),
    items: z
      .array(
        z.object({
          key: z.string().max(80),
          ok: z.boolean(),
          detail: z.string().max(500),
          healed: z.boolean(),
        }),
      )
      .max(100),
  }),
  repos: z
    .array(
      z.object({
        name: z.string().max(100),
        mode: z.enum(["keep", "sprint"]),
        branch: z.string().max(200),
        behind: z.number().int().min(0),
        ahead: z.number().int().min(0),
        dirty: z.boolean(),
      }),
    )
    .max(200),
  currentTask: taskIdSchema.nullable(),
  readiness: readinessSchema.optional(),
  resources: resourcesSchema.optional(),
  share: shareSchema.optional(),
});
export type Heartbeat = z.infer<typeof heartbeatSchema>;

export interface HeartbeatResponse {
  ok: true;
  serverTime: string;
  /** Unread messages waiting for this login. */
  unread: number;
}

// ---- repos ---------------------------------------------------------------------------------------

export interface OrgRepo {
  name: string;
  description: string | null;
  private: boolean;
  defaultBranch: string;
  url: string;
  /** Departments whose packs list this repo. */
  departments: Department[];
}

/** An outside GitHub repo the engine references, with a one-line bilingual why. */
export interface Reference {
  /** "owner/name" */
  repo: string;
  /** https://github.com/owner/name */
  url: string;
  note: { en: string; ar: string };
  /** The shelf it stands on. An older app ignores it and shows one list. */
  group?: ReferenceGroup;
}

/** An outside product or model we keep an eye on: no GitHub repo, only its own page. */
export interface ReferenceProduct {
  name: string;
  /** Its official page, https only. */
  url: string;
  note: { en: string; ar: string };
  group: ReferenceGroup;
}

/** The shelves of the references, in the order they are shown. */
export type ReferenceGroup = "computer" | "agents" | "stack" | "media" | "growth" | "support";

/** GET /api/machine/repos — the org repos this login's profile may see. */
export interface ReposResponse {
  repos: OrgRepo[];
  /** Outside repos we reference; the same for every login. */
  references: Reference[];
  /** Kept apart from `references`: released apps split every row there as "owner/name". An older app ignores this. */
  products?: ReferenceProduct[];
}

// ---- messages ------------------------------------------------------------------------------------

export type MessageKind = "note" | "job" | "nudge" | "request";

export interface MachineMessage {
  id: string;
  from: string;
  to: string;
  kind: MessageKind;
  body: { text: string; taskId?: string; requestId?: string };
  createdAt: string;
  readAt: string | null;
}

/** POST /api/machine/messages */
export const sendMessageSchema = z.object({
  to: z.string().regex(/^[a-z0-9-]{1,32}$/),
  kind: z.enum(["note", "job", "nudge", "request"]),
  body: z.object({
    text: z.string().trim().min(1).max(4000),
    taskId: taskIdSchema.optional(),
  }),
});

/** GET /api/machine/messages → { messages } (unread first, newest first; marks them read). */
export interface MessagesResponse {
  messages: MachineMessage[];
}

// ---- team ----------------------------------------------------------------------------------------

export interface MachineStatus {
  login: string;
  name: string;
  os: string;
  departments: Department[];
  lastSeenAt: string | null;
  /** False when any health item failed and was not healed. */
  healthOk: boolean | null;
  currentTask: string | null;
  /** Last reported resources; null until a machine on the new app has sent a heartbeat. */
  resources: Resources | null;
  /** The pool opt-in; null = never reported (treated as not sharing). */
  share: Share | null;
  /** Seen within the last {@link ONLINE_WINDOW_MS}. */
  online: boolean;
  /** Last reported readiness percent (0–100); null until the machine has sent one. */
  readinessPercent: number | null;
  /** The last reported doctor verdict; null for machines on an app without the doctor. */
  gate: Gate | null;
  /** Adoption: UTC days in the last 7 with a heartbeat (0–7). Omitted when the activity store is unavailable. */
  activeDays7?: number;
  /** UTC days in the last 30 with a heartbeat (0–30). Omitted when the activity store is unavailable. */
  activeDays30?: number;
  /** Prompts the login's gate uploaded in the last 7 days. Omitted when the count is unavailable. */
  prompts7?: number;
}

/** A machine counts as online when its last heartbeat is newer than this (heartbeats run every 10 min). */
export const ONLINE_WINDOW_MS = 15 * 60 * 1000;

/** GET /api/machine/team?department=<d> */
export interface TeamResponse {
  machines: MachineStatus[];
}

// ---- the pool (shared compute) ------------------------------------------------------------------
//
// Heavy jobs run on a teammate's idle machine. Rules: opt-in donors only (`share.enabled`), fixed
// allow-listed kinds (POOL_KINDS), never Claude runs. Files go through presigned S3 links under
// `pool/<jobId>/in/<name>` and `pool/<jobId>/out/<name>` (keys are always built by the server; the
// 7-day expiry is a bucket lifecycle rule on the `pool/` prefix). All routes need the bearer token.
//
//   POST /api/machine/pool          create (requester)  -> PoolCreateResponse (job is `uploading`; presigned PUTs for inputs)
//   POST /api/machine/pool/ready    requester PUT its inputs -> { ok } uploading -> queued (requester only)
//   GET  /api/machine/pool          list                -> PoolListResponse   (mine + the donor queue)
//   POST /api/machine/pool/claim    donor takes a job   -> PoolClaimResponse  (compare-and-swap, 2 claims max)
//   POST /api/machine/pool/progress donor heartbeat     -> PoolProgressResponse (cancelled=true: stop now)
//   POST /api/machine/pool/done     donor finished run  -> PoolDoneResponse   (ok: presigned PUTs for outputs)
//   POST /api/machine/pool/finish   donor uploaded      -> { ok } marks the job done; the requester gets a MachineMessage
//   POST /api/machine/pool/cancel   requester cancels (uploading|queued|running); donor releases a running job to the queue
//
// Only `queued` jobs can be claimed, so a donor never starts on inputs that are still uploading. An `uploading`
// job older than POOL_UPLOAD_STALE_MS is cancelled lazily. A donor whose gate fails or is stale gets `doctor`.
//
// A running job with no progress for POOL_STALE_MS goes back to the queue (lazily, on list and claim).

export const POOL_STALE_MS = 15 * 60 * 1000;
export const POOL_MAX_CLAIMS = 2;
export const POOL_GET_SECONDS = 600;
export const POOL_LOG_MAX = 4096;
/** An `uploading` job that never reached /pool/ready within this is cancelled. */
export const POOL_UPLOAD_STALE_MS = 24 * 60 * 60 * 1000;
/** A donor may return up to this many output files (or one archive). */
export const POOL_MAX_OUTPUTS = 50;

const fileSchema = z.object({
  name: z.string().trim().min(1).max(200),
  size: z.number().int().min(0).max(UPLOAD_MAX_BYTES),
  contentType: z.string().trim().min(1).max(120),
});

export const transcribeParamsSchema = z.object({
  model: z.enum(["base", "small", "medium", "large-v3"]).optional(),
  language: z
    .string()
    .regex(/^[a-z]{2}$/)
    .optional(),
  format: z.enum(["srt", "txt"]),
});
export const renderParamsSchema = z
  .object({
    engine: z.enum(["eevee", "cycles"]),
    frameStart: z.number().int().min(0).max(1_000_000),
    frameEnd: z.number().int().min(0).max(1_000_000),
    format: z.enum(["png", "mp4"]),
  })
  .refine((p) => p.frameEnd >= p.frameStart, {
    message: "frameEnd < frameStart",
  });
export const encodeParamsSchema = z.object({
  preset: z.enum(["h264-web", "hevc", "proxy"]),
});

/** Long recordings for the main gate's VibeVoice-ASR engine on a GPU donor (machine voice/VIBEVOICE.md). */
export const vibevoiceParamsSchema = z.object({
  lang: z
    .string()
    .regex(/^[a-z]{2}$/)
    .nullable()
    .optional(),
  hotwords: z.array(z.string().max(80)).max(60),
});

export const poolParamsSchemas = {
  transcribe: transcribeParamsSchema,
  render: renderParamsSchema,
  encode: encodeParamsSchema,
  "stt.vibevoice": vibevoiceParamsSchema,
} as const;

export const poolNeedsSchema = z.object({
  ramBytes: z.number().min(0).optional(),
  gpu: z.boolean().optional(),
  diskBytes: z.number().min(0).optional(),
});
export type PoolNeeds = z.infer<typeof poolNeedsSchema>;

/** POST /api/machine/pool — `params` is validated against the kind's schema above. */
export const poolCreateSchema = z
  .object({
    kind: poolKindSchema,
    params: z.record(z.string(), z.unknown()),
    target: z
      .string()
      .regex(/^[a-z0-9-]{1,32}$/)
      .optional(),
    files: z.array(fileSchema).min(1).max(10),
    needs: poolNeedsSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (!poolParamsSchemas[v.kind].safeParse(v.params).success)
      ctx.addIssue({
        code: "custom",
        path: ["params"],
        message: "invalid params for kind",
      });
  });
export type PoolCreate = z.infer<typeof poolCreateSchema>;

export type PoolStatus =
  "uploading" | "queued" | "running" | "done" | "failed" | "cancelled";

export interface PoolFile {
  name: string;
  key: string;
  size: number;
  contentType: string;
}

export interface PoolJob {
  id: string;
  kind: PoolKind;
  params: Record<string, unknown>;
  requester: string;
  target: string | null;
  donor: string | null;
  status: PoolStatus;
  inputs: PoolFile[];
  /** Done jobs only. `getUrl` is a presigned GET (10 min) and only appears in `mine`. */
  outputs: (PoolFile & { getUrl?: string })[] | null;
  needs: PoolNeeds | null;
  progress: number;
  log: string;
  claims: number;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface PoolUpload {
  name: string;
  key: string;
  putUrl: string;
  contentType: string;
}

export interface PoolCreateResponse {
  job: PoolJob;
  uploads: PoolUpload[];
}

export interface PoolListResponse {
  /** My jobs (requester = me), newest first, max 50. */
  mine: PoolJob[];
  /** Queued jobs I may claim: target null or me; empty unless my share is enabled. Inputs carry no links. */
  queue: PoolJob[];
}

export const poolIdSchema = z.object({ id: z.string().min(1).max(40) });

export type PoolClaimError =
  | "not-found"
  | "taken"
  | "kind"
  | "target"
  | "share"
  | "needs"
  | "own"
  | "doctor";
export type PoolClaimResponse =
  | { ok: true; job: PoolJob; inputs: (PoolFile & { getUrl: string })[] }
  | { ok: false; error: PoolClaimError };

export const poolProgressSchema = z.object({
  id: z.string().min(1).max(40),
  progress: z.number().min(0).max(1),
  log: z.string().max(100_000).optional(),
});
/** `cancelled`: the job is no longer yours (cancelled, released or re-queued) — kill the run and clean up. */
export interface PoolProgressResponse {
  ok: boolean;
  cancelled: boolean;
}

export const poolDoneSchema = z.object({
  id: z.string().min(1).max(40),
  ok: z.boolean(),
  error: z.string().max(1000).optional(),
  outputs: z.array(fileSchema).max(POOL_MAX_OUTPUTS).default([]),
});
export type PoolDone = z.infer<typeof poolDoneSchema>;
export type PoolDoneResponse =
  { ok: true; uploads: PoolUpload[] } | { ok: false; error: string };

export const poolCancelSchema = poolIdSchema;
export const poolReadySchema = poolIdSchema;
/** POST /pool/ready: the requester says every input is PUT. 409 `{ok:false}` when it is not yours or not `uploading`. */
export type PoolReadyResponse = { ok: true } | { ok: false; error: string };

// ---- notes ----

/** A note path: relative, '/'-separated; each segment letters/digits (any script), space, '.', '_', '-', not starting or ending with space or '.', no '..'; ends in `.md`; ≤ 200 chars. Windows-safe. */
export const notePathSchema = z
  .string()
  .max(200)
  .regex(
    /^(?:[\p{L}\p{N}_-](?:[\p{L}\p{N} ._-]*[\p{L}\p{N}_-])?\/)*[\p{L}\p{N}_-](?:[\p{L}\p{N} ._-]*[\p{L}\p{N}_-])?\.md$/u,
  );
export const NOTE_MAX_BYTES = 256 * 1024;
export interface NoteMeta {
  path: string;
  hash: string;
  author: string;
  department: string | null;
  updatedAt: string;
  deleted: boolean;
}
export interface NoteDoc extends NoteMeta {
  body: string;
}
/** GET /api/machine/notes?since=<iso> → changes (tombstones included) with updatedAt >= since, oldest first, at most 500. `now` is the cursor for the next call. */
export interface NotesResponse {
  notes: NoteMeta[];
  now: string;
  more: boolean;
}
/** GET /api/machine/notes?path=<p> → { note } or 404 { error: "not_found" } */
export interface NoteResponse {
  note: NoteDoc;
}
/** POST /api/machine/notes — write or delete, guarded by the hash the writer last saw (null = it believes the note is new). */
export const putNoteSchema = z.object({
  path: notePathSchema,
  body: z.string().max(NOTE_MAX_BYTES),
  baseHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  deleted: z.boolean().optional(),
});
/** 200 { ok: true, note: NoteMeta } · 409 { ok: false, error: "conflict", note: NoteDoc } (the server's copy) */
export interface PutNoteResponse {
  ok: boolean;
  error?: "conflict";
  note: NoteMeta | NoteDoc;
}

// ---- meet ----

/** POST /api/machine/meet — a LiveKit ticket for the meeting of one calendar event. The room is derived from the uid on the server; a client never names a room. */
export const meetSchema = z.object({ uid: z.string().trim().min(1).max(255) });
export interface MeetResponse {
  url: string;
  token: string;
  room: string;
  expiresAt: string;
  /** The invite link for outside guests (clients); absent when no secret signs it. */
  guestUrl?: string;
}

/** POST /api/machine/meet/link — the guest invite link of one event's meeting. */
export const meetLinkSchema = z.object({
  uid: z.string().trim().min(1).max(255),
  lang: z.enum(["en", "ar"]).optional(),
});
export interface MeetLinkResponse {
  room: string;
  guestUrl: string;
}

/** POST /api/meet/guest (public) — a guest ticket; `k` is the key from the invite link. */
export const guestJoinSchema = z.object({
  room: z.string().regex(/^machine-[0-9a-f]{24}$/),
  k: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  name: z.string().trim().min(1).max(60),
});
export interface GuestJoinResponse {
  url: string;
  token: string;
  room: string;
  expiresAt: string;
}

// ---- prompt hub ------------------------------------------------------------------------------------
// Machines POST their prompt ledger lines; every machine GETs the team pool (src/app/api/machine/prompts).
// Full prompts are stored; secrets never are (src/lib/machine/redact.ts runs server-side, and an item
// that still matches a secret pattern after redaction is rejected with reason "secret").

export const PROMPT_SOURCES = ["typed", "voice", "history"] as const;
export const PROMPT_OUTCOMES = ["ok", "fail", "fallback", "pending"] as const;
export const PROMPT_RAW_MAX = 20000;
export const PROMPT_BATCH_MAX = 200;
export const PROMPT_PAGE_MAX = 500;

/** One prompt ledger line. `hash` = sha256 hex of `author + "\n" + createdAt + "\n" + raw` (author = the token's login, createdAt = the exact ISO string sent); the server re-verifies it. */
export const promptItemSchema = z.object({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: z.string().datetime({ offset: true }),
  department: z.string().min(1).max(64),
  source: z.enum(PROMPT_SOURCES),
  raw: z.string().min(1).max(PROMPT_RAW_MAX),
  enhanced: z
    .string()
    .max(PROMPT_RAW_MAX * 2)
    .optional(),
  // nullish, not optional: Machine 0.2.x sends `null` for a send the gate routed without a lead, and one
  // refused item failed the whole batch, so that machine's prompts never arrived again (machine 53aa26c).
  route: z.string().max(200).nullish(),
  agent: z.string().max(100).nullish(),
  lane: z.string().max(100).nullish(),
  skills: z.array(z.string().max(100)).max(50).nullish(),
  repo: z.string().max(200).nullish(),
  outcome: z.enum(PROMPT_OUTCOMES),
  score: z.number().finite().nullish(),
  margin: z.number().finite().nullish(),
  ms: z.number().int().min(0).max(2_147_483_647).nullish(),
  redactions: z.number().int().min(0).max(100000).optional(),
  // The gate's task record; older Machine builds send none of these.
  formula: z.string().max(200).nullish(),
  sub: z.string().max(64).nullish(),
  category: z.string().max(64).nullish(),
  assumptions: z.array(z.string().max(300)).max(8).nullish(),
  repoNamed: z.string().max(200).nullish(),
  refined: z.boolean().nullish(),
});
export type PromptItem = z.infer<typeof promptItemSchema>;

/** POST /api/machine/prompts body — 1..200 items. */
export const postPromptsSchema = z.object({
  prompts: z.array(promptItemSchema).min(1).max(PROMPT_BATCH_MAX),
});

/** A stored prompt as the pool returns it (adds the server-set author and receivedAt). */
export interface PromptDoc {
  hash: string;
  author: string;
  department: string;
  source: string;
  raw: string;
  enhanced: string;
  route: string | null;
  agent: string | null;
  lane: string | null;
  skills: string[];
  repo: string | null;
  outcome: string;
  score: number | null;
  margin: number | null;
  ms: number | null;
  redactions: number;
  formula: string | null;
  sub: string | null;
  category: string | null;
  assumptions: string[];
  repoNamed: string | null;
  refined: boolean;
  createdAt: string;
  receivedAt: string;
}
export type PromptRejectReason = "secret" | "hash";
/** POST → 200 { accepted: hashes, rejected: [{ hash, reason }] }. Upsert by hash; a re-post may move `pending` to ok/fail/fallback. */
export interface PostPromptsResponse {
  accepted: string[];
  rejected: { hash: string; reason: PromptRejectReason }[];
}
/** GET ?since=<iso>&dept=<d>&limit=<n ≤ 500> → the team pool, receivedAt ascending (>= since; dedupe by hash). `next` = cursor for the next page, null when drained. */
export interface PromptsResponse {
  prompts: PromptDoc[];
  next: string | null;
}

// ---- chat front layer (Jibril on Haiku) ---------------------------------------------------------------
// POST /api/machine/front: one first message in, a placement, a split or a rewrite out. The server owns the
// department list, the prompts, the schemas and the model: the body carries only the words and a choice of
// job, so the route can never become an open proxy to the company key (D-20261207-chat-front-layer-haiku).
// Every expected failure answers 200 { ok: false, reason }, so the app has one fallback path.

export const FRONT_OPS = ["decide", "split", "brief", "report", "intent", "talk"] as const;
export type FrontOp = (typeof FRONT_OPS)[number];
/** Longer text is refused, never cut. `split` is held to FRONT_SPLIT_TEXT_MAX: its prompt reads no more than that. */
export const FRONT_TEXT_MAX = 6000;
export const FRONT_SPLIT_TEXT_MAX = 4000;
/** `talk` only: the earlier turns it may carry. Three questions and their answers fit twice over. */
export const FRONT_TURNS_MAX = 12;
export const FRONT_TURN_TEXT_MAX = 2000;

export const frontRequestSchema = z.object({
  op: z.enum(FRONT_OPS),
  text: z
    .string()
    .min(1)
    .max(FRONT_TEXT_MAX)
    .refine((t) => t.trim().length > 0),
  dept: z.enum(DEPARTMENTS).optional(),
  /** `split` only: the repo the steps are for (default "kun"). */
  repo: z
    .string()
    .regex(/^[A-Za-z0-9._/-]{1,100}$/)
    .optional(),
  /** `talk` only: the conversation before `text`, oldest first. */
  turns: z
    .array(z.object({ who: z.enum(["person", "kun"]), text: z.string().min(1).max(FRONT_TURN_TEXT_MAX) }))
    .max(FRONT_TURNS_MAX)
    .optional(),
  /** `talk` only: how many questions the door has asked in this conversation. */
  asked: z.number().int().min(0).max(20).optional(),
});
export type FrontRequest = z.infer<typeof frontRequestSchema>;

export const FRONT_REASONS = [
  "off", // the lane is not switched on, or has no key
  "capped", // the team's month is spent (or closed by a billing error)
  "daily", // this login used its calls for the UTC day
  "secret", // the text still looks like a secret after redaction
  "too_long", // split reads at most FRONT_SPLIT_TEXT_MAX characters
  "timeout",
  "bad_reply", // not JSON, outside the schema, a refusal, cut off, or an invented number
  "model_error", // the API answered with an error, or could not be reached
  "billing", // the API says the credits or the workspace limit are gone: the month is closed
  "ledger", // the spend record could not be read or written, so no call was made
] as const;
export type FrontReason = (typeof FRONT_REASONS)[number];

export interface FrontStep {
  title: string;
  dept: Department;
  lane: "lookup" | "research" | "build" | "mechanical";
  depends_on: number[];
  acceptance: string;
  repo: string;
}
export interface FrontDecision {
  kind: "answer" | "delegate" | "split" | "unsure";
  dept: Department | null;
  route: "quick" | "do" | "plan" | null;
  reply: string;
}
/** `report`: one Report-an-issue text classified (kun#373). The verdict is the app's rule, never the model's. */
export interface FrontReport {
  class:
    | "bug"
    | "support"
    | "feature"
    | "question"
    | "spam"
    | "destructive"
    | "unclear";
  confidence: number;
  reason_en: string;
  reason_ar: string;
}
export interface FrontBrief {
  task: string;
  details: string[];
  missing: string[];
}
/** `talk`: one turn of the chat door (kun#570). */
export interface FrontTalk {
  /** chat = small talk · run = send it on as it is · ask = one question · ready = enough to plan. */
  next: "chat" | "run" | "ask" | "ready";
  say: string;
  goal: string;
  /** 0 to 10. */
  sure: number;
  dept: Department | null;
  facts: string[];
  /** Empty unless `next` is ask; `options` too. */
  question: string;
  options: string[];
}
export type FrontResponse =
  | { ok: false; reason: FrontReason }
  | { ok: true; op: "decide"; decision: FrontDecision; why: string; ms: number }
  | { ok: true; op: "split"; steps: FrontStep[]; ms: number }
  | { ok: true; op: "brief"; brief: FrontBrief; ms: number }
  | { ok: true; op: "report"; report: FrontReport; ms: number }
  /** `intent`: a lane id of departments/_shared/intents.json, or "unsure" (machine#229). */
  | { ok: true; op: "intent"; intent: string; ms: number }
  | { ok: true; op: "talk"; talk: FrontTalk; ms: number };

// ---- live voice: the talk endpoint (machine#183, kun#421) ----------------------------------------------
// POST /api/machine/talk streams Haiku's spoken-style reply as server-sent events. The body carries words and context only;
// the prompt, the tool, the model and the cap are the server's (the front lane's key and monthly cap).

export const TALK_TEXT_MAX = 2000;
export const TALK_HISTORY_MAX = 20;
export const TALK_CHAT_MAX = 6;
export const TALK_CHAT_TEXT_MAX = 600;

/**
 * Where the person is (department, repo, sub-department, block) is context, never a reason to refuse a turn (kun#461).
 * The app sends `null` for a level with nothing selected, and `.optional()` refused that: every turn asked from a place
 * with no sub-department or block ended as `invalid`. `null` and a value that does not fit are both read as absent, so
 * an odd name is dropped before it reaches the prompt or a search pattern.
 */
const place = <T extends z.ZodType>(schema: T) =>
  schema
    .nullish()
    .catch(undefined)
    .transform((v) => v ?? undefined);

export const talkRequestSchema = z.object({
  text: z
    .string()
    .min(1)
    .max(TALK_TEXT_MAX)
    .refine((t) => t.trim().length > 0),
  lang: z.enum(["ar", "en"]).nullable(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        text: z.string().max(TALK_TEXT_MAX),
      }),
    )
    .max(TALK_HISTORY_MAX),
  dept: place(z.enum(DEPARTMENTS)),
  repo: place(z.string().regex(/^[A-Za-z0-9._/-]{1,100}$/)),
  /** The selected sub-department and block (kun#449): the brain searches there first, then wider. */
  sub: place(z.string().regex(/^[A-Za-z0-9._-]{1,64}$/)),
  block: place(z.string().regex(/^[A-Za-z0-9._-]{1,64}$/)),
  /** A short note the app builds from the Mac's video ledger (kun#449). Untrusted: the server caps and cleans it, and a bad value is dropped, never a rejected turn. */
  now: z.string().optional().catch(undefined),
  /** What is on screen when the turn is asked (kun#470). Context, never a reason to refuse a turn. */
  screen: place(z.string().regex(/^[A-Za-z0-9._/-]{1,64}$/)),
  /** The person's local time to the minute, with its offset: 2026-12-14T16:45+02:00. */
  time: place(z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}[+-]\d{2}:\d{2}$/)),
  /** The last messages of the chat open on screen, oldest first. The app sends them only from a chat that is not
   *  private; the server cannot know. The block keeps the last TALK_CHAT_MAX and cuts each to TALK_CHAT_TEXT_MAX. */
  chat: place(z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(20_000) })).max(50)),
  /** Kun may use this person's computer right now (kun#632): the app sends true only while the switch is on and it can be stopped. */
  computer: place(z.literal(true)),
});
export type TalkRequest = z.infer<typeof talkRequestSchema>;

export const TALK_ERROR_REASONS = [
  "off",
  "cap",
  "billing",
  "model_error",
  "invalid",
] as const;
export type TalkErrorReason = (typeof TALK_ERROR_REASONS)[number];

/** Where a turn's company brief came from (the `timing` event). */
export const TALK_BRIEF_FROMS = [
  "memory",
  "shared",
  "stale",
  "built",
  "fallback",
  "late",
  "none",
] as const;
export type TalkBriefFrom = (typeof TALK_BRIEF_FROMS)[number];

/** What the question's knowledge search did (the `timing` event). */
export const TALK_NOTES_STATES = ["hit", "none", "late", "off"] as const;
export type TalkNotesState = (typeof TALK_NOTES_STATES)[number];

/** Where one answered turn's wait went: numbers and fixed codes only, never a word of what was said. */
export interface TalkTiming {
  type: "timing";
  ms: {
    auth: number;
    brief: number;
    notes: number;
    ledger: number;
    model: number;
    total: number;
  };
  brief: TalkBriefFrom;
  notes: TalkNotesState;
  tokens: { in: number; read: number; write: number };
  /** The instance that answered: its count of talk requests (this one included) and the ms since its first. `n` 1 is the request that started it. */
  inst?: { n: number; age: number };
}

export type TalkEvent =
  | { type: "delta"; text: string }
  | { type: "handoff"; dept: Department; text: string }
  /** The person asked for something on their own computer. No text: the app acts on the words it heard, never on the model's. */
  | { type: "computer" }
  | TalkTiming
  | { type: "done" }
  | { type: "error"; reason: TalkErrorReason };

/** A fact proposed for the company brain (.claude/memory/facts/). Routes: /api/machine/brain/{proposals,decide,applied}. */
export type BrainProposalType = "user" | "feedback" | "project" | "reference";
export type BrainProposalStatus =
  "pending" | "accepted" | "rejected" | "applied";
export interface BrainProposal {
  id: string;
  author: string;
  department: string | null;
  slug: string;
  title: string;
  type: BrainProposalType;
  body: string;
  status: BrainProposalStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  reason: string | null;
  appliedSha: string | null;
  createdAt: string;
  /** Whether the caller may accept or reject it (engine rights, or lead of its department). */
  canDecide: boolean;
}
/** POST /api/machine/brain/proposals → 201 { proposal }; 422 { error: "secret" } when the text holds a secret. */
export interface ProposeBrainRequest {
  title: string;
  slug: string;
  type: BrainProposalType;
  body: string;
  department?: string;
}
/** GET /api/machine/brain/proposals[?status=accepted] → the caller's own plus those they can decide (engine + status=accepted: the ones waiting for the Mac). */
export interface BrainProposalsResponse {
  proposals: BrainProposal[];
}
/** POST /api/machine/brain/decide → { proposal }; 403 not a lead, 409 not pending. */
export interface DecideBrainRequest {
  id: string;
  decision: "accept" | "reject";
  reason?: string;
}
/** POST /api/machine/brain/applied (engine rights) → { proposal } with status "applied". */
export interface AppliedBrainRequest {
  id: string;
  sha: string;
}

// ---- requests to Abdout (CONTRACT.md section 7) ----------------------------------------------------

export const REQUEST_TYPES = [
  "github.invite",
  "slack.invite",
  "crm.user",
  "neon.member",
  "mailbox",
  "gist.share",
] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];
export const REQUEST_STATUSES = [
  "pending",
  "approved",
  "done",
  "declined",
  "failed",
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/** POST /api/machine/requests. crm.user needs payload.workspace; it is the "workspace" of the open-request key. */
export const requestCreateSchema = z
  .object({
    type: z.enum(REQUEST_TYPES),
    payload: z.record(z.string(), z.unknown()).default({}),
  })
  .refine((v) => JSON.stringify(v.payload).length <= 4000, {
    message: "payload too large",
  })
  .refine(
    (v) =>
      v.type !== "crm.user" ||
      /^[a-z0-9-]{1,40}$/.test(
        String((v.payload as { workspace?: unknown }).workspace ?? ""),
      ),
    {
      message: "crm.user needs payload.workspace",
    },
  );
export type RequestCreate = z.infer<typeof requestCreateSchema>;

/** POST /api/machine/requests/:id/decide (lead or engine). */
export const requestDecideSchema = z.object({
  decision: z.enum(["approve", "decline"]),
  note: z.string().trim().max(500).optional(),
});

/** POST /api/machine/requests/:id/done|failed (engine). */
export const requestFinishSchema = z.object({
  note: z.string().trim().max(500).optional(),
});

export interface MachineRequestView {
  id: string;
  login: string;
  type: RequestType;
  workspace: string | null;
  payload: Record<string, unknown>;
  status: RequestStatus;
  note: string | null;
  decidedBy: string | null;
  createdAt: string;
  updatedAt: string;
  doneAt: string | null;
}

/** POST answers { request }; GET answers { requests }. */
export interface RequestCreateResponse {
  request: MachineRequestView;
  created: boolean;
}
export interface RequestListResponse {
  requests: MachineRequestView[];
}

/** GET /api/machine/words: our proper names for speech recognition, in priority order (kun#490). `also` is the same name in the other script. */
export type WordKind = "product" | "person" | "client" | "repo" | "department";
export interface WordsResponse {
  words: { w: string; kind: WordKind; also?: string[] }[];
  at: string;
}

// ---- pictures through OpenRouter (kun#613) -------------------------------------------------------------
// POST /api/machine/image: a prompt in, one picture out. The key, the model and the cap are the server's
// (D-20261226-openrouter-image-cap). A picture can take minutes: the app's own timeout must be longer than
// the server's (IMAGE_TIMEOUT_MS in image.ts, 150 s).
// A request may also ask for no ground (`background`) and carry pictures to follow (`refs`). Both are optional:
// a client that sends only a prompt and a ratio is served as before.

export const IMAGE_PROMPT_MAX = 8000;
export const IMAGE_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"] as const;
export type ImageRatio = (typeof IMAGE_RATIOS)[number];
/** Reference pictures one request may carry. The model takes 16; three keep a request and its hold small. */
export const IMAGE_REFS_MAX = 3;
/** One reference, in base64 characters: about 2.2 MB of picture. */
export const IMAGE_REF_B64_MAX = 3_000_000;

/** `gpt` is GPT Image and what a request that names none gets. */
export type ImageModel = keyof typeof media.images;
export const IMAGE_MODELS = Object.keys(media.images) as [ImageModel, ...ImageModel[]];

export const imageRequestSchema = z.object({
  prompt: z
    .string()
    .min(1)
    .max(IMAGE_PROMPT_MAX)
    .refine((t) => t.trim().length > 0),
  ratio: z.enum(IMAGE_RATIOS).optional(),
  model: z.enum(IMAGE_MODELS).optional(),
  /** Twice the edge, four times the pixels, and a dearer picture: for a sheet that is cut into parts. */
  large: z.literal(true).optional(),
  /** The picture comes back as a PNG with no ground behind the figure. Left out, the model draws a ground. */
  background: z.literal("transparent").optional(),
  /**
   * Pictures the new one should follow: a character's sheet, an earlier drawing. Each is the file's own bytes in
   * base64 (PNG, JPEG or WebP), never a link: the server fetches nothing on a caller's word.
   */
  refs: z
    .array(
      z
        .string()
        .min(1)
        .max(IMAGE_REF_B64_MAX)
        .regex(/^[A-Za-z0-9+/]+={0,2}$/),
    )
    .min(1)
    .max(IMAGE_REFS_MAX)
    .optional(),
});
export type ImageRequest = z.infer<typeof imageRequestSchema>;

export type ImageMediaType = "image/png" | "image/jpeg" | "image/webp";

/** 200. */
export interface ImageResponse {
  ok: true;
  b64: string;
  mediaType: ImageMediaType;
  model: string;
  /** Card fee included: what this picture counted against the month. */
  costMicroUsd: number;
  /** How many reference pictures the server sent on. Absent when none were: a server that does not know `refs` drops them silently. */
  refs?: number;
  /** The server asked for the large size. Absent otherwise, and from a server that does not know `large`. */
  large?: true;
  /** The server asked for no ground. Absent otherwise, and from a server that does not know `background`. */
  transparent?: true;
}

/** bad_request 400 · cap 429 (month spent) · daily 429 (person's limit) · refused 422 · unavailable 503 · failed 502. */
export type ImageError = "bad_request" | "cap" | "daily" | "refused" | "unavailable" | "failed";
export interface ImageFailure {
  error: ImageError;
}

// ---- clips through OpenRouter (kun#624) ----------------------------------------------------------------
// POST /api/machine/clip starts one clip and answers a ticket; GET /api/machine/clip?ticket=… says how it is going,
// and with &file=1 hands over the finished file. A clip takes minutes, so nothing waits on an open request.
// The key, the prices and the cap are the server's (D-20261230-clip-lane-cap).

export const CLIP_PROMPT_MAX = 4000;
export const CLIP_RATIOS = ["16:9", "9:16", "1:1"] as const;
export type ClipRatio = (typeof CLIP_RATIOS)[number];
export type ClipModel = keyof typeof media.clips;
export const CLIP_MODELS = Object.keys(media.clips) as [ClipModel, ...ClipModel[]];

const clipFrame = z
  .string()
  .min(1)
  .max(IMAGE_REF_B64_MAX)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/);

export const clipRequestSchema = z.object({
  prompt: z
    .string()
    .min(1)
    .max(CLIP_PROMPT_MAX)
    .refine((t) => t.trim().length > 0),
  model: z.enum(CLIP_MODELS),
  seconds: z.number().int().min(1).max(30),
  ratio: z.enum(CLIP_RATIOS),
  /** The picture the clip opens on, and the one it ends on: the file's own bytes in base64, never a link. */
  first: clipFrame.optional(),
  last: clipFrame.optional(),
  /** Ask the model for its own sound. Left out, the clip is silent: narration and music are laid in the edit. */
  sound: z.literal(true).optional(),
  /** 1080p, for a final. Left out, 720p. */
  fine: z.literal(true).optional(),
});
export type ClipRequest = z.infer<typeof clipRequestSchema>;

/** 202. The ticket is all a client needs to come back later; only the login that started the clip can use it. */
export interface ClipStarted {
  ok: true;
  ticket: string;
  model: string;
  /** Held against the month until the real cost is known, card fee included. */
  holdMicroUsd: number;
}

/** 200 on GET. `costMicroUsd` is there once the provider has said it. */
export interface ClipState {
  ok: true;
  state: "running" | "done" | "failed";
  costMicroUsd?: number;
}

/** bad_request 400 · refused 422 · cap 429 · daily 429 · unavailable 503 · failed 502 · gone 410 (the provider deleted the file). */
export type ClipError = "bad_request" | "refused" | "cap" | "daily" | "unavailable" | "failed" | "gone";
export interface ClipFailure {
  error: ClipError;
}
