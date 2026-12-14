// Delivery numbers for every repo in .claude/flow.json, cached 15 minutes (databayt/kun#467).
import { unstable_cache } from "next/cache";
import flow from "../../../.claude/flow.json";
import {
  doraStats,
  emptyMain,
  emptyPulls,
  mainVerdict,
  pullStats,
} from "./compute";
import { fetchRepoInputs } from "./fetch";
import type { DeliveryReport, FlowKind, RepoDelivery } from "./types";

const WINDOW_DAYS = 30;
const CACHE_SECONDS = 15 * 60;

interface FlowRepo {
  flow: FlowKind;
  verdict: string;
}

async function repoDelivery(name: string, cfg: FlowRepo, now: Date): Promise<RepoDelivery> {
  const base: RepoDelivery = {
    repo: name,
    flow: cfg.flow,
    main: emptyMain(cfg.verdict),
    pulls: emptyPulls(),
    dora: null,
    error: null,
  };
  try {
    const i = await fetchRepoInputs(name, cfg.verdict, now, WINDOW_DAYS);
    return {
      ...base,
      main: mainVerdict(i.runs, cfg.verdict, now, WINDOW_DAYS),
      pulls: pullStats(i.pulls, now, WINDOW_DAYS, flow.size.soft, flow.tiers.labels),
      dora: doraStats(i.deployments, i.source, now, WINDOW_DAYS),
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ...base, error: msg.split("\n")[0].slice(0, 200) };
  }
}

async function build(): Promise<DeliveryReport> {
  const now = new Date();
  const repos = await Promise.all(
    Object.entries(flow.repos as Record<string, FlowRepo>).map(([n, c]) =>
      repoDelivery(n, c, now),
    ),
  );
  const report: DeliveryReport = {
    generatedAt: now.toISOString(),
    windowDays: WINDOW_DAYS,
    repos,
  };
  // A report where nothing could be read (no token, GitHub down) must not be cached for 15 minutes:
  // unstable_cache stores only what returns, so hand the report back through a throw.
  if (repos.length > 0 && repos.every((r) => r.error)) throw new UnreadableReport(report);
  return report;
}

class UnreadableReport extends Error {
  constructor(readonly report: DeliveryReport) {
    super("delivery: no repo could be read");
  }
}

// Cache Components is off in this app (no `cacheComponents` in next.config), so `use cache` does not
// apply; unstable_cache is the documented way to cache non-fetch data with a revalidate window.
const cached = unstable_cache(build, ["delivery-v1"], {
  revalidate: CACHE_SECONDS,
  tags: ["delivery"],
});

export async function getDelivery(): Promise<DeliveryReport> {
  try {
    return await cached();
  } catch (e) {
    if (e instanceof UnreadableReport) return e.report;
    throw e;
  }
}
