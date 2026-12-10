"use client";

// The per-brand queue on Publish: waiting for approval, scheduled, failed and
// sent, grouped for one brand or for all of them. The brand lives in the URL
// (`?brand=`). Drafts come from the review queue the page already reads; the
// decided rows come from one server read per view.

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarClock, CheckCircle2, Clock } from "lucide-react";
import { listQueueBoard } from "@/actions/post-social";
import type { QueueRow } from "@/lib/social-core";
import { cn } from "@/lib/utils";
import { fill } from "@/components/root/social/dictionary";
import { MediaThumb } from "@/components/root/social/media-thumb";
import { SOCIAL_PRODUCTS } from "@/components/root/social/products";
import { useSocial } from "@/components/root/social/provider";
import {
  BrandTabs,
  useBrandParam,
} from "@/components/root/social/brand-tabs";

interface BoardItem {
  id: string;
  brand: string;
  channel?: string;
  text: string;
  mediaUrl?: string;
  when: string;
  note?: string | null;
  url?: string | null;
  draft?: boolean;
}

export function QueueBoard() {
  const { t, lang, reviewQueue } = useSocial();
  const { drafts, loadDraft } = reviewQueue;
  const { brand, setBrand } = useBrandParam();

  // All brands: the badge counts. The selected brand: its own read, so the
  // sent cap is per brand rather than shared by every brand.
  const [allRows, setAllRows] = useState<QueueRow[]>([]);
  const [brandRows, setBrandRows] = useState<QueueRow[] | null>(null);

  useEffect(() => {
    let live = true;
    void listQueueBoard().then((r) => live && r.ok && setAllRows(r.variants ?? []));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!brand) return;
    let live = true;
    void listQueueBoard(brand).then(
      (r) => live && setBrandRows(r.ok ? (r.variants ?? []) : []),
    );
    return () => {
      live = false;
      setBrandRows(null);
    };
  }, [brand]);

  // Needs-attention count per brand: waiting + scheduled/sending + failed.
  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const d of drafts) out[d.brand] = (out[d.brand] ?? 0) + 1;
    for (const r of allRows) {
      if (r.kind !== "published") out[r.brand] = (out[r.brand] ?? 0) + 1;
    }
    return out;
  }, [drafts, allRows]);

  const groups = useMemo(() => {
    const rows = brand ? (brandRows ?? []) : allRows;
    const row = (r: QueueRow): BoardItem => ({
      id: r.id,
      brand: r.brand,
      channel: r.channel,
      text: r.text,
      mediaUrl: r.mediaUrls[0],
      when: r.when,
      note: r.error,
      url: r.url,
    });
    const byWhen = (dir: 1 | -1) => (a: BoardItem, b: BoardItem) =>
      dir * a.when.localeCompare(b.when);
    return {
      waiting: drafts
        .filter((d) => !brand || d.brand === brand)
        .map<BoardItem>((d) => ({
          id: d.id,
          brand: d.brand,
          text: d.ar || d.en || d.brief,
          mediaUrl: d.mediaUrls[0],
          when: d.createdAt,
          draft: true,
        }))
        .sort(byWhen(-1)),
      scheduled: rows
        .filter((r) => r.kind === "scheduled" || r.kind === "sending")
        .map(row)
        .sort(byWhen(1)),
      failed: rows.filter((r) => r.kind === "failed").map(row).sort(byWhen(-1)),
      sent: rows
        .filter((r) => r.kind === "published")
        .map(row)
        .sort(byWhen(-1)),
    };
  }, [brand, brandRows, allRows, drafts]);

  const sections = [
    { key: "waiting", title: t.queueWaiting, Icon: Clock, items: groups.waiting },
    { key: "scheduled", title: t.queueScheduled, Icon: CalendarClock, items: groups.scheduled },
    { key: "failed", title: t.queueFailed, Icon: AlertTriangle, items: groups.failed },
    { key: "sent", title: t.queueSent, Icon: CheckCircle2, items: groups.sent },
  ] as const;

  const label = (id: string) => {
    const p = SOCIAL_PRODUCTS.find((x) => x.id === id);
    return p ? (lang === "ar" ? p.labelAr : p.label) : id;
  };
  const when = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? ""
      : d.toLocaleString(lang === "ar" ? "ar" : "en-GB", {
          dateStyle: "medium",
          timeStyle: "short",
        });
  };

  return (
    <section
      aria-label={t.queueTitle}
      className="mx-auto mt-10 w-full max-w-3xl space-y-5 text-start"
    >
      <BrandTabs value={brand} onChange={setBrand} counts={counts} />

      {sections.map(({ key, title, Icon, items }) => (
        <div key={key} className="space-y-2">
          <h3 className="text-muted-foreground flex items-center gap-2 text-xs font-medium">
            <Icon className="size-3.5" />
            {title}
            <span className="tabular-nums">{items.length}</span>
          </h3>
          {items.length === 0 ? (
            <p className="text-muted-foreground/60 px-1 text-xs">
              {t.queueEmpty}
            </p>
          ) : (
            <ul className="divide-border/50 divide-y rounded-2xl border">
              {items.map((item) => (
                <li
                  key={`${key}:${item.id}`}
                  className={cn(
                    "flex items-start gap-3 p-3 text-sm",
                    item.draft && "hover:bg-accent/40 cursor-pointer",
                  )}
                  onClick={
                    item.draft
                      ? () => {
                          void loadDraft(item.id);
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }
                      : undefined
                  }
                >
                  {item.mediaUrl && (
                    <MediaThumb
                      src={item.mediaUrl}
                      className="size-10 shrink-0 rounded-lg object-cover"
                    />
                  )}
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span dir="auto" className="line-clamp-2 text-start leading-relaxed">
                      {item.text}
                    </span>
                    <span className="text-muted-foreground/70 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                      {!brand && (
                        <span className="border-input rounded-full border px-2 py-0.5 text-[10px]">
                          {label(item.brand)}
                        </span>
                      )}
                      {item.channel && <span>{item.channel}</span>}
                      <span dir="auto">{when(item.when)}</span>
                      {item.url && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="underline"
                        >
                          {t.queueOpenPost}
                        </a>
                      )}
                    </span>
                    {item.note && (
                      <span dir="auto" className="text-rose-500 text-[11px]">
                        {key === "scheduled"
                          ? fill(t.queueRetrying, { error: item.note })
                          : item.note}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  );
}
