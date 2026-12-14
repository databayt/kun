import { Badge } from "@/components/ui/badge";
import type { Locale } from "@/components/local/config";
import type { RepoDelivery } from "@/lib/delivery/types";
import {
  count,
  NA,
  duration,
  minutesAsDuration,
  percent,
  sinceHours,
  STATE_CLASS,
  STATE_COPY,
} from "./format";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-5">
      <h3 className="text-muted-foreground mb-2 text-xs font-semibold tracking-wide uppercase">
        {title}
      </h3>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">{children}</dl>
    </section>
  );
}

interface RepoCardProps {
  repo: RepoDelivery;
  generatedAt: string;
  windowDays: number;
  lang: Locale;
}

export default function RepoCard({ repo, generatedAt, windowDays, lang }: RepoCardProps) {
  const ar = lang === "ar";
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const { main, pulls, dora } = repo;
  const since = sinceHours(main.since, generatedAt);
  const w = `${windowDays} ${t("days", "يوم")}`;
  // A repo that commits to main merges no pull requests: show only what is open there.
  const hasMerges = repo.flow === "pull-request" || pulls.merged > 0;

  return (
    <article className="border-border rounded-lg border p-6">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{repo.repo}</h2>
        <Badge variant="outline">
          {repo.flow === "main-only" ? t("commits to main", "إيداع مباشر على main") : t("pull requests", "طلبات الدمج")}
        </Badge>
        {!repo.error && (
          <Badge variant="outline" className={STATE_CLASS[main.state]}>
            {ar ? STATE_COPY[main.state].ar : STATE_COPY[main.state].en}
          </Badge>
        )}
        {!repo.error && since !== null && (
          <span className="text-muted-foreground text-sm">
            {t("for", "منذ")} {duration(since, lang)}
          </span>
        )}
      </header>

      {repo.error ? (
        <p className="text-destructive mt-4 text-sm">
          {t("Could not read GitHub for this repo", "تعذرت قراءة GitHub لهذا المستودع")}: {repo.error}
        </p>
      ) : (
        <>
          <Block title={`${t("Main", "الفرع الرئيسي")} (${main.workflow ?? NA})`}>
            <Stat label={t(`Pass rate, ${w}`, `نسبة النجاح، ${w}`)} value={percent(main.passRate)} />
            <Stat label={t("Passed / runs", "الناجحة / التشغيلات")} value={`${count(main.passed)} / ${count(main.runs)}`} />
            <Stat
              label={t(`Time red, ${w}`, `زمن الاحمرار، ${w}`)}
              value={main.state === "none" ? NA : duration(main.hoursRed, lang)}
            />
          </Block>

          <Block title={t("Pull requests", "طلبات الدمج")}>
            {hasMerges && (
              <>
                <Stat label={t("Merged", "المدموجة")} value={count(pulls.merged)} />
                <Stat
                  label={t("Median lines", "وسيط الأسطر")}
                  value={count(pulls.medianLines === null ? null : Math.round(pulls.medianLines))}
                />
                <Stat label={t("Over 400 lines", "فوق 400 سطر")} value={percent(pulls.over400)} />
                <Stat
                  label={t("Median open to merge", "وسيط الفتح إلى الدمج")}
                  value={minutesAsDuration(pulls.medianOpenToMergeMinutes, lang)}
                />
              </>
            )}
            <Stat label={t("Open now", "المفتوحة الآن")} value={count(pulls.open)} />
            <Stat label={t("Oldest open", "أقدم مفتوح")} value={duration(pulls.oldestOpenHours, lang)} />
          </Block>

          {hasMerges && (
            <Block title={t("Tier mix (merged)", "توزيع الفئات (المدموجة)")}>
              <Stat label="ship" value={count(pulls.tiers.ship)} />
              <Stat label="show" value={count(pulls.tiers.show)} />
              <Stat label="ask" value={count(pulls.tiers.ask)} />
              <Stat label={t("none", "بلا")} value={count(pulls.tiers.none)} />
            </Block>
          )}

          {dora ? (
            <Block title={`DORA (${dora.source === "deployments" ? t("deployments", "النشر") : t("releases", "الإصدارات")})`}>
              <Stat label={t("Deploys", "عمليات النشر")} value={count(dora.deployments)} />
              <Stat label={t("Per week", "في الأسبوع")} value={count(dora.perWeek)} />
              <Stat label={t("Lead time (median)", "زمن التسليم (وسيط)")} value={duration(dora.leadTimeHoursMedian, lang)} />
              <Stat label={t("Change fail rate", "نسبة فشل التغيير")} value={percent(dora.changeFailRate)} />
              <Stat label={t("Recovery (median)", "زمن التعافي (وسيط)")} value={duration(dora.recoveryHoursMedian, lang)} />
              <Stat label={t("Rework rate", "نسبة إعادة العمل")} value={percent(dora.reworkRate)} />
            </Block>
          ) : (
            <p className="text-muted-foreground mt-5 text-sm">
              {t("No deploys recorded yet", "لا عمليات نشر مسجلة بعد")}
            </p>
          )}
        </>
      )}
    </article>
  );
}


