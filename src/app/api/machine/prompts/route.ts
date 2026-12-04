import { db } from "@/lib/db";
import { authenticate, isResponse, json, readBody, sha256Hex } from "@/lib/machine/auth";
import { PROMPT_PAGE_MAX, postPromptsSchema } from "@/lib/machine/contract";
import type { PostPromptsResponse, PromptDoc, PromptItem, PromptsResponse } from "@/lib/machine/contract";
import { findSecrets, redact } from "@/lib/machine/redact";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 200;

const isUniqueViolation = (e: unknown): boolean =>
  typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2002";

interface Row {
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
  createdAt: Date;
  receivedAt: Date;
}

const toDoc = (r: Row): PromptDoc => ({
  ...r,
  createdAt: r.createdAt.toISOString(),
  receivedAt: r.receivedAt.toISOString(),
});

export async function GET(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const params = new URL(request.url).searchParams;

  let since: Date | undefined;
  const rawSince = params.get("since");
  if (rawSince) {
    since = new Date(rawSince);
    if (Number.isNaN(since.getTime())) return json({ error: "bad_request" }, 400);
  }
  const dept = params.get("dept");
  const rawLimit = params.get("limit");
  let limit = DEFAULT_LIMIT;
  if (rawLimit !== null) {
    limit = Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1) return json({ error: "bad_request" }, 400);
    limit = Math.min(limit, PROMPT_PAGE_MAX);
  }

  // The team pool: every machine token reads every prompt. `>=` + the client deduping by hash means a
  // write that commits just behind the cursor is never missed.
  const rows = await db.machinePrompt.findMany({
    where: {
      ...(since ? { receivedAt: { gte: since } } : {}),
      ...(dept ? { department: dept } : {}),
    },
    orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
    take: limit,
  });
  const next = rows.length === limit ? rows[rows.length - 1].receivedAt.toISOString() : null;
  return json({ prompts: rows.map(toDoc), next } satisfies PromptsResponse);
}

/** The fields a re-post may change: the outcome lands later (pending → ok/fail/fallback). raw/author/createdAt never change. */
const mutable = (p: PromptItem, enhanced: string, redactions: number, assumptions: string[]) => ({
  enhanced,
  route: p.route ?? null,
  agent: p.agent ?? null,
  lane: p.lane ?? null,
  skills: p.skills ?? [],
  repo: p.repo ?? null,
  outcome: p.outcome,
  score: p.score ?? null,
  margin: p.margin ?? null,
  ms: p.ms ?? null,
  redactions,
  formula: p.formula ?? null,
  sub: p.sub ?? null,
  category: p.category ?? null,
  assumptions,
  repoNamed: p.repoNamed ?? null,
  refined: p.refined ?? false,
});

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticate(request);
  if (isResponse(auth)) return auth;
  const input = await readBody(request, postPromptsSchema);
  if (isResponse(input)) return input;

  const accepted: string[] = [];
  const rejected: PostPromptsResponse["rejected"] = [];

  for (const p of input.prompts) {
    // The author is the token's login; a client cannot post as someone else because the hash covers it.
    if ((await sha256Hex(`${auth.login}\n${p.createdAt}\n${p.raw}`)) !== p.hash) {
      rejected.push({ hash: p.hash, reason: "hash" });
      continue;
    }
    const raw = redact(p.raw);
    const enhanced = redact(p.enhanced ?? "");
    // Assumptions are free text too: same redact + secret check as raw/enhanced.
    const assumptions = (p.assumptions ?? []).map((a) => redact(a));
    if (
      findSecrets(raw.text).length > 0 ||
      findSecrets(enhanced.text).length > 0 ||
      assumptions.some((a) => findSecrets(a.text).length > 0)
    ) {
      rejected.push({ hash: p.hash, reason: "secret" });
      continue;
    }
    const redactions = (p.redactions ?? 0) + raw.count + enhanced.count + assumptions.reduce((n, a) => n + a.count, 0);
    const update = mutable(p, enhanced.text, redactions, assumptions.map((a) => a.text));
    const create = {
      hash: p.hash,
      author: auth.login,
      department: p.department,
      source: p.source,
      raw: raw.text,
      createdAt: new Date(p.createdAt),
      ...update,
    };
    try {
      // A hash binds author + time + raw, so an existing row is this same prompt: only its outcome moves.
      await db.machinePrompt.upsert({ where: { hash: p.hash }, create, update });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      // Two posts of the same hash raced to create; the loser updates.
      await db.machinePrompt.update({ where: { hash: p.hash }, data: update });
    }
    accepted.push(p.hash);
  }

  return json({ accepted, rejected } satisfies PostPromptsResponse);
}
