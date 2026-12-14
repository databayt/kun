// The Delivery contract (databayt/kun#467). The desktop app mirrors it with serde: do not
// rename or add fields.
export type FlowKind = "main-only" | "pull-request";
export type MainState = "green" | "red" | "running" | "none";

export interface DeliveryReport {
  generatedAt: string; // ISO 8601
  windowDays: number; // 30
  repos: RepoDelivery[];
}
export interface RepoDelivery {
  repo: string; // "kun"
  flow: FlowKind;
  main: MainVerdict;
  pulls: PullStats;
  dora: Dora | null;
  error: string | null; // one line when GitHub could not be read for this repo; other fields then hold empty defaults
}
export interface MainVerdict {
  workflow: string | null;
  state: MainState;
  since: string | null; // ISO: start of the current green or red stretch
  url: string | null; // the latest run
  runs: number; // completed runs (success or failure) on main inside the window
  passed: number;
  passRate: number | null; // passed / runs; null when runs is 0
  hoursRed: number; // hours inside the window during which the latest completed run was a failure
}
export interface PullStats {
  merged: number; // merged inside the window
  medianLines: number | null; // additions + deletions
  over400: number | null; // share of merged pulls above size.soft, 0..1
  medianOpenToMergeMinutes: number | null;
  open: number;
  oldestOpenHours: number | null;
  tiers: { ship: number; show: number; ask: number; none: number }; // merged pulls by tier label
}
export interface Dora {
  source: "deployments" | "releases";
  deployments: number; // inside the window
  perWeek: number;
  leadTimeHoursMedian: number | null;
  changeFailRate: number | null; // 0..1
  recoveryHoursMedian: number | null;
  reworkRate: number | null; // 0..1
}
