import { describe, expect, it } from "vitest";
import {
  doraStats,
  mainVerdict,
  median,
  pullStats,
  type DeploymentInput,
  type PullInput,
  type RunInput,
} from "./compute";

const NOW = new Date("2026-12-15T12:00:00Z");
const at = (daysAgo: number, hour = 0): string =>
  new Date(NOW.getTime() - daysAgo * 86_400_000 + hour * 3_600_000).toISOString();

const run = (
  created: string,
  conclusion: string | null,
  over: Partial<RunInput> = {},
): RunInput => ({
  status: conclusion === null ? "in_progress" : "completed",
  conclusion,
  createdAt: created,
  updatedAt: created,
  url: `https://x/${created}`,
  ...over,
});

describe("median", () => {
  it("handles empty, odd and even counts", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe("mainVerdict", () => {
  it("is none with no runs", () => {
    const v = mainVerdict([], "CI", NOW, 30);
    expect(v).toMatchObject({ state: "none", runs: 0, passRate: null, hoursRed: 0, since: null });
  });

  it("is green and dates the stretch from its first run", () => {
    const v = mainVerdict(
      [run(at(5), "failure"), run(at(4), "success"), run(at(2), "success")],
      "CI",
      NOW,
      30,
    );
    expect(v.state).toBe("green");
    expect(v.since).toBe(at(4));
    expect(v.runs).toBe(3);
    expect(v.passed).toBe(2);
    expect(v.passRate).toBeCloseTo(0.667, 3);
  });

  it("is red on timed_out and startup_failure", () => {
    expect(mainVerdict([run(at(1), "timed_out")], "CI", NOW, 30).state).toBe("red");
    expect(mainVerdict([run(at(1), "startup_failure")], "CI", NOW, 30).state).toBe("red");
  });

  it("ignores cancelled and skipped runs everywhere", () => {
    const v = mainVerdict(
      [run(at(3), "success"), run(at(2), "cancelled"), run(at(1), "skipped")],
      "CI",
      NOW,
      30,
    );
    expect(v.state).toBe("green");
    expect(v.runs).toBe(1);
    expect(v.url).toBe(`https://x/${at(3)}`);
    expect(mainVerdict([run(at(1), "cancelled")], "CI", NOW, 30).state).toBe("none");
  });

  it("reports running when the newest run is not complete, keeping the stretch", () => {
    const v = mainVerdict([run(at(3), "success"), run(at(0, -1), null)], "CI", NOW, 30);
    expect(v.state).toBe("running");
    expect(v.since).toBe(at(3));
    expect(v.runs).toBe(1);
  });

  it("counts red hours from a failure to the next completed run", () => {
    const v = mainVerdict(
      [run(at(3), "failure"), run(at(2), "success", { updatedAt: at(3, 10) })],
      "CI",
      NOW,
      30,
    );
    // failure updatedAt = at(3); next completed updatedAt = at(3) + 10h
    expect(v.hoursRed).toBe(10);
    expect(v.state).toBe("green");
  });

  it("runs the red clock to now while the latest run is a failure", () => {
    const v = mainVerdict([run(at(0, -6), "failure")], "CI", NOW, 30);
    expect(v.state).toBe("red");
    expect(v.hoursRed).toBe(6);
  });

  it("clips a red stretch that started before the window", () => {
    const v = mainVerdict([run(at(35), "failure")], "CI", NOW, 30);
    expect(v.hoursRed).toBe(30 * 24);
    expect(v.runs).toBe(0); // the old run is outside the window
    expect(v.passRate).toBeNull();
    expect(v.since).toBe(at(35));
  });
});

const pull = (over: Partial<PullInput> = {}): PullInput => ({
  createdAt: at(2),
  mergedAt: at(1),
  additions: 100,
  deletions: 20,
  labels: [],
  ...over,
});
const LABELS = { ship: "ship", show: "show", ask: "ask" };

describe("pullStats", () => {
  it("returns empty defaults for no pulls", () => {
    const s = pullStats([], NOW, 30, 400, LABELS);
    expect(s).toMatchObject({
      merged: 0,
      medianLines: null,
      over400: null,
      medianOpenToMergeMinutes: null,
      open: 0,
      oldestOpenHours: null,
    });
  });

  it("takes medians over merged pulls only, even count averages", () => {
    const s = pullStats(
      [
        pull({ additions: 10, deletions: 0 }),
        pull({ additions: 300, deletions: 100 }), // 400: not over
        pull({ additions: 401, deletions: 0 }), // over
        pull({ additions: 50, deletions: 50 }),
        pull({ mergedAt: at(40), additions: 9999 }), // outside window
        pull({ mergedAt: null, additions: 9999 }), // open
      ],
      NOW,
      30,
      400,
      LABELS,
    );
    expect(s.merged).toBe(4);
    expect(s.medianLines).toBe(250); // 10,100,400,401 -> (100+400)/2
    expect(s.over400).toBe(0.25);
    expect(s.medianOpenToMergeMinutes).toBe(1440);
    expect(s.open).toBe(1);
  });

  it("measures the oldest open pull and counts tiers", () => {
    const s = pullStats(
      [
        pull({ mergedAt: null, createdAt: at(1) }),
        pull({ mergedAt: null, createdAt: at(2) }),
        pull({ labels: ["ship"] }),
        pull({ labels: ["show", "bug"] }),
        pull({ labels: ["ask", "ship"] }),
        pull({ labels: ["other"] }),
      ],
      NOW,
      30,
      400,
      LABELS,
    );
    expect(s.oldestOpenHours).toBe(48);
    expect(s.tiers).toEqual({ ship: 1, show: 1, ask: 1, none: 1 });
  });
});

const dep = (daysAgo: number, over: Partial<DeploymentInput> = {}): DeploymentInput => ({
  createdAt: at(daysAgo),
  sha: `sha${daysAgo}`,
  state: "success",
  kind: "normal",
  ...over,
});

describe("doraStats", () => {
  it("is null with no deployments in the window", () => {
    expect(doraStats([], "deployments", NOW, 30)).toBeNull();
    expect(doraStats([dep(45)], "deployments", NOW, 30)).toBeNull();
  });

  it("counts per week and leaves optional medians null", () => {
    const d = doraStats([dep(2), dep(1)], "deployments", NOW, 28);
    expect(d).toMatchObject({
      source: "deployments",
      deployments: 2,
      perWeek: 0.5,
      leadTimeHoursMedian: null,
      changeFailRate: 0,
      recoveryHoursMedian: null,
      reworkRate: 0,
    });
  });

  it("knows only the frequency of releases: failure and rework are unknown, not zero", () => {
    const d = doraStats([dep(2), dep(1)], "releases", NOW, 28);
    expect(d).toMatchObject({
      source: "releases",
      deployments: 2,
      perWeek: 0.5,
      changeFailRate: null,
      recoveryHoursMedian: null,
      reworkRate: null,
    });
  });

  it("takes lead time over every commit date", () => {
    const d = doraStats(
      [dep(1, { commitDates: [at(1, -2), at(1, -4), at(1, -6), at(1, -10)] })],
      "deployments",
      NOW,
      30,
    );
    expect(d?.leadTimeHoursMedian).toBe(5); // 2,4,6,10 -> 5
  });

  it("marks the deployment before a hotfix or rollback as failed", () => {
    const d = doraStats(
      [
        dep(4),
        dep(3),
        dep(3, { kind: "hotfix", createdAt: at(3, 3) }),
        dep(2),
        dep(1, { kind: "rollback" }),
      ],
      "deployments",
      NOW,
      30,
    );
    expect(d?.deployments).toBe(5);
    // failed: the one before the hotfix (index 1) and the one before the rollback (index 3)
    expect(d?.changeFailRate).toBe(0.4);
    expect(d?.reworkRate).toBe(0.4);
    // recoveries: 3h (dep(3) -> hotfix) and 24h (dep(2) -> rollback)
    expect(d?.recoveryHoursMedian).toBe(13.5);
  });

  it("counts a failure or error state as failed without a recovery sample", () => {
    const d = doraStats(
      [dep(3, { state: "failure" }), dep(2, { state: "error" }), dep(1)],
      "deployments",
      NOW,
      30,
    );
    expect(d?.changeFailRate).toBeCloseTo(0.667, 3);
    expect(d?.recoveryHoursMedian).toBeNull();
    expect(d?.reworkRate).toBe(0);
  });

  it("does not double count a deployment failed by state and by a hotfix", () => {
    const d = doraStats(
      [dep(3, { state: "failure" }), dep(2, { kind: "hotfix" })],
      "deployments",
      NOW,
      30,
    );
    expect(d?.changeFailRate).toBe(0.5);
  });
});
