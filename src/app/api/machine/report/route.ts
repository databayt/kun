// The Kun desktop app's "report an issue" (databayt/machine#51). Bearer = the machine token
// (resolveMobileReporter in report.config.ts); the report service key never leaves kun.
//   POST application/json         -> { ref, status, issue? }
//   POST multipart/form-data file -> { key }   (screenshot / voice note)
//   GET                           -> { reports } this login's own reports
import { createMobileReportRoute } from "@/lib/report-client/routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST } = createMobileReportRoute();
