"use client";

// The calendar, real — and since 2026-08-26 the same box the other stages
// wear on top of it.
//
// content/social/pillars.json IS the recurring calendar: per-brand briefs the
// Monday seeder rotates into the draft queue by ISO week. This panel renders
// that file (statically imported — a commit redeploys the page, the showroom
// precedent), highlights the briefs this week's rotation picks, shows where
// each brief currently sits in the queue (from a 14-day server read — the
// seeder's own dedup window), and lets a contributor queue any brief now via
// the same requestSocialDraft the agent window uses.
//
// The box and the list are two questions off one file, which is why both are
// here rather than one replacing the other. The list answers "what is the plan
// this week" — every brief in the plan's own order, the rotation's picks
// marked, a queue chip on each. The box answers "give me something to post
// about admission", which is the question a person actually arrives with.
// Media's stage made the same split first: the grid browses, the box finds.
//
// WHY THE STATE LIVES HERE. Both surfaces can file a brief and both draw the
// result, so `queueing` and the optimistic `justQueued` belong to neither.
// Queue from the box and the card below has to grey out in the same breath —
// one owner, two readers.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { requestSocialDraft } from "@/actions/post-social";
import { fill } from "@/components/root/social/dictionary";
import { pillarsFor } from "@/components/root/social/pillars";
import { useSocial } from "@/components/root/social/provider";
import { BrandTabs, useBrandParam } from "@/components/root/social/brand-tabs";
import type { ProductId } from "@/components/root/social/products";
import { StageFrame } from "@/components/root/social/stage";
import {
  CalendarSpotlight,
  type CalendarRow,
} from "@/components/root/social/calendar-spotlight";
import {
  SEED_COUNT,
  isoWeek,
  weeklyPickIndexes,
} from "@/components/root/social/rotation";
import { dueSlots, planFor } from "@/components/root/social/plan";
import { datedDraftSlots } from "@/lib/social-planned";
import { MonthPlan, type PlannedSlot } from "@/components/root/social/month-plan";

/** A live draft turn that answers a plan slot. */
export interface SlotDraft {
  id: string;
  slot: string;
  status: string;
}

/** An imported draft with a planned day and no plan slot (plannedFor is an ISO instant). */
export interface DatedDraft {
  id: string;
  brand: string;
  brief: string;
  ar: string | null;
  en: string | null;
  feature: string | null;
  plannedFor: string;
  status: string;
}

export interface RecentAsk {
  brand: string;
  brief: string;
  status: string;
  createdAt: string;
}

const STATE_KEYS = {
  pending: "calendarStatePending",
  answered: "calendarStateAnswered",
  consumed: "calendarStateConsumed",
  dismissed: "calendarStateDismissed",
  failed: "calendarStateFailed",
} as const;

/**
 * The slot's standing: the most decided of its live turns wins — one approved
 * turn makes the slot approved, whatever else is still in review.
 */
const STATE_RANK = ["consumed", "answered", "pending", "failed", "dismissed"];

export function CalendarPanel({
  recent,
  slotDrafts,
  datedDrafts = [],
}: {
  recent: RecentAsk[];
  slotDrafts: SlotDraft[];
  datedDrafts?: DatedDraft[];
}) {
  const { lang, t, product, setProduct } = useSocial();
  const { brand: urlBrand, setBrand: setUrlBrand } = useBrandParam();
  // A link with ?brand= opens that brand's calendar; the tabs then keep the
  // URL and the provider's brand in step.
  useEffect(() => {
    if (urlBrand && urlBrand !== product) setProduct(urlBrand as ProductId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlBrand]);
  const askCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const r of recent) out[r.brand] = (out[r.brand] ?? 0) + 1;
    return out;
  }, [recent]);
  const router = useRouter();
  const week = isoWeek(new Date());

  // The dated plan, when the brand has one — each slot joined to its draft.
  const planned: PlannedSlot[] = useMemo(() => {
    const best = new Map<string, SlotDraft>();
    for (const d of slotDrafts) {
      const held = best.get(d.slot);
      if (
        !held ||
        STATE_RANK.indexOf(d.status) < STATE_RANK.indexOf(held.status)
      ) {
        best.set(d.slot, d);
      }
    }
    const fromPlan: PlannedSlot[] = planFor(product).map((s) => {
      const d = best.get(s.key);
      return { ...s, draftId: d?.id ?? null, state: d?.status ?? null };
    });
    // Dated drafts with no slot sit on the grid at their Khartoum day. A brand
    // with no plan keeps its pillar list (the grid replaces it only when a
    // plan exists), so they join only where the grid is already shown.
    if (fromPlan.length === 0) return fromPlan;
    const dated: PlannedSlot[] = datedDraftSlots(
      datedDrafts
        .filter((d) => d.brand === product)
        .map((d) => ({ ...d, plannedFor: new Date(d.plannedFor), state: d.status })),
    ).map((s) => ({ ...s, state: s.state }));
    return [...fromPlan, ...dated].sort((a, b) => a.date.localeCompare(b.date));
  }, [product, slotDrafts, datedDrafts]);

  const [queueing, setQueueing] = useState<string | null>(null);
  // Optimistic queue state for briefs asked from either surface — the server
  // read behind `recent` is a page load old.
  const [justQueued, setJustQueued] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  /**
   * The plan, with the two facts the file itself does not carry.
   *
   * `pillarsFor` rather than a local reader: it validates the shape and skips
   * a malformed row, and this file used to keep an unvalidated copy of the
   * same three lines. One plan, one reader.
   */
  const rows: CalendarRow[] = useMemo(() => {
    // A dated plan answers the box with what is due: overdue and this week's
    // slots, each pressed straight into the Draft stage on its concept.
    if (planned.length > 0) {
      const due = new Set(dueSlots(product).map((s) => s.key));
      const weekStart = new Date();
      weekStart.setUTCDate(weekStart.getUTCDate() - ((weekStart.getUTCDay() + 6) % 7));
      const thisWeek = weekStart.toISOString().slice(0, 10);
      return planned
        .filter((s) => due.has(s.key))
        .map((s) => ({
          id: s.key,
          pillar: `${s.kind} · ${s.feature}`,
          brief: s.angle,
          isPick: s.date >= thisWeek,
          state: s.state,
          opensStage:
            s.state === null ||
            s.state === "answered" ||
            s.state === "dismissed" ||
            s.state === "failed",
        }));
    }
    const briefs = pillarsFor(product);
    const picks = new Set(weeklyPickIndexes(briefs.length, week, SEED_COUNT));
    return briefs.map((brief, index) => ({
      id: brief.id,
      pillar: brief.pillar,
      brief: brief.brief,
      isPick: picks.has(index),
      // The seeder's dedup key, exactly: (brand, brief) within 14 days.
      state:
        justQueued[brief.id] ??
        recent.find((r) => r.brand === product && r.brief === brief.brief)
          ?.status ??
        null,
    }));
  }, [product, week, recent, justQueued, planned]);

  const stateLabel = (status: string) => {
    const key = STATE_KEYS[status as keyof typeof STATE_KEYS];
    return key ? t[key] : status;
  };

  const queueNow = async (row: CalendarRow) => {
    // A plan slot is written, not blindly queued: the Draft stage shows its
    // concept first, then kicks the AI off from it.
    const slot = planned.find((s) => s.key === row.id);
    if (slot) {
      router.push(
        slot.draftId && slot.state === "answered"
          ? `/${lang}/social/publish?draft=${slot.draftId}`
          : `/${lang}/social/draft?slot=${encodeURIComponent(slot.key)}`,
      );
      return;
    }
    if (row.state !== null || queueing !== null) return;
    setQueueing(row.id);
    setError(null);
    try {
      const res = await requestSocialDraft({ product, brief: row.brief });
      if (res.ok) {
        setJustQueued((prev) => ({ ...prev, [row.id]: "pending" }));
      } else {
        setError(`${t.errorMsg}${res.error}`);
      }
    } catch (err: unknown) {
      setError(
        `${t.errorMsg}${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setQueueing(null);
    }
  };

  // Everything under the fold: the week's own facts, then the plan in full.
  // It is browsing, so it sits where Media's showroom sits — outside the
  // screen the box holds, and a press down here releases the stage's lock.
  const below = (
    <section className="full-bleed from-background to-muted/20 flex flex-col bg-gradient-to-b pb-16 md:pb-24">
      <div
        className={cn(
          "mx-auto flex w-full flex-col px-4",
          planned.length > 0 ? "max-w-6xl" : "max-w-4xl",
        )}
      >
        <div className="mb-8 text-center">
          <h3 className="text-primary text-base font-medium">
            {planned.length > 0 ? t.calendarMonthTitle : t.calendarTitle}
          </h3>
          <p className="text-muted-foreground mx-auto mt-3 max-w-xl text-sm leading-relaxed font-light">
            {planned.length > 0 ? t.calendarMonthIntro : t.calendarIntro}
          </p>
        </div>

        <div
          className={cn(
            "mx-auto mb-4 flex w-full max-w-3xl flex-wrap items-center gap-2",
            planned.length > 0 && "hidden",
          )}
        >
          <span className="bg-muted flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium">
            <CalendarClock className="size-3.5" />
            {fill(t.calendarWeek, { week })}
          </span>
          <span className="text-muted-foreground text-xs">
            {fill(t.calendarSeedNote, { count: SEED_COUNT })}
          </span>
        </div>

        {planned.length > 0 ? (
          <MonthPlan
            slots={planned}
            lang={lang}
            t={t}
            stateLabel={stateLabel}
          />
        ) : rows.length > 0 ? (
          <ul className="mx-auto w-full max-w-3xl space-y-2">
            {rows.map((row) => (
              <li
                key={row.id}
                className={cn(
                  "border-border rounded-2xl border p-4 text-start",
                  row.isPick && "border-foreground/30 bg-muted/40",
                )}
              >
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  {row.isPick && (
                    <span className="bg-primary text-primary-foreground rounded-full px-2 py-0.5 text-[10px] font-medium tracking-wider uppercase">
                      {t.calendarThisWeek}
                    </span>
                  )}
                  <span className="bg-muted rounded-full px-2 py-0.5 text-[10px] font-medium tracking-wider uppercase">
                    {row.pillar}
                  </span>
                  <span className="text-muted-foreground ms-auto font-mono text-[10px]">
                    {row.id}
                  </span>
                </div>
                <p className="text-muted-foreground line-clamp-3 text-sm leading-relaxed">
                  {row.brief}
                </p>
                <div className="mt-3 flex items-center gap-2">
                  {row.state ? (
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-medium tracking-wider uppercase",
                        row.state === "consumed" &&
                          "bg-emerald-500/10 text-emerald-500",
                        row.state === "answered" &&
                          "bg-primary/10 text-primary",
                        row.state === "pending" && "bg-muted text-foreground",
                        (row.state === "dismissed" || row.state === "failed") &&
                          "bg-muted text-muted-foreground",
                      )}
                    >
                      {stateLabel(row.state)}
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => queueNow(row)}
                      disabled={queueing !== null}
                      className="h-7 rounded-full text-xs"
                    >
                      {queueing === row.id
                        ? t.calendarQueueing
                        : t.calendarQueueNow}
                    </Button>
                  )}
                  {row.state && !justQueued[row.id] && (
                    <span className="text-muted-foreground text-xs">
                      {t.calendarAskedRecently}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="border-border mx-auto w-full max-w-3xl rounded-2xl border border-dashed p-8 text-center">
            <p className="text-muted-foreground mx-auto max-w-md text-sm leading-relaxed">
              {t.calendarNoPillars}
            </p>
          </div>
        )}

        <p className="mt-8 text-center">
          <Link
            href={`/${lang}/docs/social/strategy`}
            className="text-primary text-sm hover:underline"
          >
            {t.stageNoteDocs}
            <ArrowRight className="ms-1 inline size-4 align-middle rtl:rotate-180" />
          </Link>
        </p>
      </div>
    </section>
  );

  return (
    <StageFrame title={t.calendarStageTitle} below={below}>
      {({ onEngagedChange, triggerCenter }) => (
        <>
          <div className="mx-auto mb-4 flex w-full max-w-3xl justify-start">
            <BrandTabs
              showAll={false}
              value={product}
              counts={askCounts}
              onChange={(b) => {
                if (!b) return;
                setProduct(b as ProductId);
                setUrlBrand(b);
              }}
            />
          </div>
          <CalendarSpotlight
            rows={rows}
            queueing={queueing}
            onQueue={queueNow}
            stateLabel={stateLabel}
            onEngagedChange={onEngagedChange}
            triggerCenter={triggerCenter}
          />

          {error && (
            <p
              role="alert"
              className="mx-auto mt-4 max-w-3xl rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-500"
            >
              {error}
            </p>
          )}
        </>
      )}
    </StageFrame>
  );
}
