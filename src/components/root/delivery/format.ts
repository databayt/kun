// Number formatting for the Delivery page. Latin digits in both languages; "n/a" for a missing value.
import type { Locale } from "@/components/local/config";
import type { MainState } from "@/lib/delivery/types";

export const NA = "n/a";

const num = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

export const count = (n: number | null): string => (n === null ? NA : num.format(n));
export const percent = (r: number | null): string =>
  r === null ? NA : `${num.format(Math.round(r * 1000) / 10)}%`;

/** Minutes under an hour, whole hours under two days (42 h), then days with one decimal (19.2 d). The Machine app's Delivery screen uses the same steps. */
export function duration(hours: number | null, lang: Locale): string {
  if (hours === null) return NA;
  const ar = lang === "ar";
  if (hours < 1) return `${Math.round(hours * 60)} ${ar ? "د" : "min"}`;
  if (hours < 48) return `${Math.round(hours)} ${ar ? "س" : "h"}`;
  return `${Math.round((hours / 24) * 10) / 10} ${ar ? "يوم" : "d"}`;
}

export const minutesAsDuration = (m: number | null, lang: Locale): string =>
  m === null ? NA : duration(m / 60, lang);

export function sinceHours(since: string | null, generatedAt: string): number | null {
  if (!since) return null;
  return Math.max(0, (Date.parse(generatedAt) - Date.parse(since)) / 3_600_000);
}

export const STATE_COPY: Record<MainState, { en: string; ar: string }> = {
  green: { en: "Green", ar: "أخضر" },
  red: { en: "Red", ar: "أحمر" },
  running: { en: "Running", ar: "قيد التشغيل" },
  none: { en: "No runs", ar: "لا تشغيلات" },
};

// Semantic tokens only: green maps to primary, red to destructive.
export const STATE_CLASS: Record<MainState, string> = {
  green: "bg-primary text-primary-foreground border-transparent",
  red: "bg-destructive text-white border-transparent",
  running: "bg-secondary text-secondary-foreground border-transparent",
  none: "text-muted-foreground",
};
