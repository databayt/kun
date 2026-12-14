// Reads GitHub for one repo (through the machine API's gh()) and returns the compute inputs.
import { gh } from "@/lib/machine/github";
import type { DeploymentInput, PullInput, RunInput } from "./compute";
import type { Dora } from "./types";

const ORG = "databayt";
const DAY = 86_400_000;
// A failure just before the window can still be red inside it, so runs reach back further.
const RUN_LOOKBACK_DAYS = 14;
// GitHub lists at most 1,000 runs for one query.
const RUN_PAGES = 10;
const MAX_DEPLOYMENTS = 60;
const MAX_COMMITS = 250;

export interface RepoInputs {
  runs: RunInput[];
  pulls: PullInput[];
  deployments: DeploymentInput[];
  source: Dora["source"];
}

async function ok<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await gh(path, init);
  if (!res.ok) throw new Error(`GitHub ${res.status} for ${path.split("?")[0]}`);
  return (await res.json()) as T;
}

interface ApiRun {
  event: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  updated_at: string;
  html_url: string;
}

/** The id of the workflow with this display name: its runs are then listed alone, not among every workflow's. */
async function workflowId(repo: string, workflow: string): Promise<number | null> {
  const data = await ok<{ workflows: { id: number; name: string }[] }>(
    `/repos/${ORG}/${repo}/actions/workflows?per_page=100`,
  );
  return data.workflows.find((w) => w.name === workflow)?.id ?? null;
}

async function fetchRuns(repo: string, workflow: string, since: Date): Promise<RunInput[]> {
  const id = await workflowId(repo, workflow);
  if (id === null) return []; // the verdict workflow does not exist in this repo yet
  const out: RunInput[] = [];
  const created = encodeURIComponent(`>=${since.toISOString().slice(0, 10)}`);
  for (let page = 1; page <= RUN_PAGES; page++) {
    const data = await ok<{ workflow_runs: ApiRun[] }>(
      `/repos/${ORG}/${repo}/actions/workflows/${id}/runs?branch=main&per_page=100&page=${page}&created=${created}`,
    );
    for (const r of data.workflow_runs) {
      if (r.event !== "push" && r.event !== "merge_group") continue;
      out.push({
        status: r.status,
        conclusion: r.conclusion,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        url: r.html_url,
      });
    }
    if (data.workflow_runs.length < 100) break;
  }
  return out;
}

interface GqlPull {
  createdAt: string;
  mergedAt: string | null;
  additions: number;
  deletions: number;
  labels: { nodes: { name: string }[] };
}

const PULL_FIELDS = `... on PullRequest { createdAt mergedAt additions deletions labels(first: 20) { nodes { name } } }`;

async function fetchPulls(repo: string, since: Date): Promise<PullInput[]> {
  const day = since.toISOString().slice(0, 10);
  const query = `query {
    merged: search(query: "repo:${ORG}/${repo} is:pr is:merged merged:>=${day}", type: ISSUE, first: 100) { nodes { ${PULL_FIELDS} } }
    open: search(query: "repo:${ORG}/${repo} is:pr is:open", type: ISSUE, first: 100) { nodes { ${PULL_FIELDS} } }
  }`;
  const data = await ok<{
    data?: { merged: { nodes: GqlPull[] }; open: { nodes: GqlPull[] } };
    errors?: { message: string }[];
  }>("/graphql", { method: "POST", body: JSON.stringify({ query }) });
  if (!data.data) throw new Error(`GitHub GraphQL: ${data.errors?.[0]?.message ?? "no data"}`);
  return [...data.data.merged.nodes, ...data.data.open.nodes]
    .filter((n) => n && n.createdAt)
    .map((n) => ({
      createdAt: n.createdAt,
      mergedAt: n.mergedAt,
      additions: n.additions,
      deletions: n.deletions,
      labels: n.labels.nodes.map((l) => l.name),
    }));
}

interface ApiDeployment {
  id: number;
  sha: string;
  created_at: string;
  payload: unknown;
}

function kindOf(payload: unknown): DeploymentInput["kind"] {
  let p = payload;
  if (typeof p === "string") {
    try {
      p = JSON.parse(p);
    } catch {
      return "normal";
    }
  }
  const k = (p as { kind?: unknown } | null)?.kind;
  return k === "hotfix" || k === "rollback" ? k : "normal";
}

async function latestState(repo: string, id: number): Promise<string> {
  const statuses = await ok<{ state: string }[]>(
    `/repos/${ORG}/${repo}/deployments/${id}/statuses?per_page=20`,
  );
  // A superseded deployment ends as "inactive"; any failure along the way still counts.
  const bad = statuses.find((s) => s.state === "failure" || s.state === "error");
  return bad ? bad.state : (statuses[0]?.state ?? "pending");
}

async function commitDates(repo: string, base: string, head: string): Promise<string[] | undefined> {
  try {
    const cmp = await ok<{ commits: { commit: { committer: { date: string } } }[] }>(
      `/repos/${ORG}/${repo}/compare/${base}...${head}?per_page=${MAX_COMMITS}`,
    );
    return cmp.commits.slice(0, MAX_COMMITS).map((c) => c.commit.committer.date);
  } catch {
    return undefined; // a force-pushed or pruned sha: no lead time for this one
  }
}

async function fetchDeployments(repo: string, since: Date): Promise<DeploymentInput[]> {
  const list = await ok<ApiDeployment[]>(
    `/repos/${ORG}/${repo}/deployments?environment=production&per_page=100`,
  ); // newest first
  const inWindow = list
    .map((d, i) => ({ d, prev: list[i + 1] }))
    .filter(({ d }) => new Date(d.created_at) >= since)
    .slice(0, MAX_DEPLOYMENTS);
  return Promise.all(
    inWindow.map(async ({ d, prev }) => ({
      createdAt: d.created_at,
      sha: d.sha,
      state: await latestState(repo, d.id),
      kind: kindOf(d.payload),
      commitDates: prev ? await commitDates(repo, prev.sha, d.sha) : undefined,
    })),
  );
}

async function fetchReleases(repo: string, since: Date): Promise<DeploymentInput[]> {
  const list = await ok<
    { draft: boolean; published_at: string | null; target_commitish: string }[]
  >(`/repos/${ORG}/${repo}/releases?per_page=100`);
  return list
    .filter((r) => !r.draft && r.published_at && new Date(r.published_at) >= since)
    .map((r) => ({
      createdAt: r.published_at as string,
      sha: r.target_commitish,
      state: "success",
      kind: "normal" as const,
    }));
}

export async function fetchRepoInputs(
  repo: string,
  workflow: string,
  now: Date,
  windowDays: number,
): Promise<RepoInputs> {
  const since = new Date(now.getTime() - windowDays * DAY);
  const [runs, pulls, deployments] = await Promise.all([
    fetchRuns(repo, workflow, new Date(since.getTime() - RUN_LOOKBACK_DAYS * DAY)),
    fetchPulls(repo, since),
    fetchDeployments(repo, since),
  ]);
  if (deployments.length > 0) return { runs, pulls, deployments, source: "deployments" };
  return { runs, pulls, deployments: await fetchReleases(repo, since), source: "releases" };
}
