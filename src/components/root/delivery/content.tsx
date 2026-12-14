import Link from "next/link";
import type { Locale } from "@/components/local/config";
import { getDelivery } from "@/lib/delivery";
import RepoCard from "./repo-card";

interface DeliveryContentProps {
  lang: Locale;
}

export default async function DeliveryContent({ lang }: DeliveryContentProps) {
  const isAr = lang === "ar";
  const report = await getDelivery();

  return (
    <div className="mx-auto max-w-3xl px-6 py-16 lg:px-0">
      <h1 className="text-3xl font-semibold tracking-tight">
        {isAr ? "أرقام التسليم" : "Delivery"}
      </h1>
      <p className="text-muted-foreground mt-2 text-base">
        {isAr ? "القواعد في " : "The rules are in "}
        <Link
          // Docs are served under /en only; the Arabic page is the twin named <page>.ar.
          href={isAr ? "/en/docs/machine/github-workflow.ar" : "/en/docs/machine/github-workflow"}
          className="text-foreground underline underline-offset-4"
        >
          {isAr ? "سير عمل GitHub" : "the GitHub workflow"}
        </Link>
        {". "}
        {isAr
          ? `آخر ${report.windowDays} يومًا. أرقام للقراءة فقط، لا تمنع شيئًا.`
          : `Last ${report.windowDays} days. Read only: nothing here blocks anything.`}
      </p>

      <div className="mt-10 space-y-4">
        {report.repos.map((repo) => (
          <RepoCard
            key={repo.repo}
            repo={repo}
            generatedAt={report.generatedAt}
            windowDays={report.windowDays}
            lang={lang}
          />
        ))}
      </div>
    </div>
  );
}
