"use client";

// The brand switcher: "All" plus one tab per brand, each with a count badge.
// The choice lives in the URL (`?brand=`), so a link opens one brand's list.
// Logical properties only, so it mirrors under RTL.

import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  SOCIAL_PRODUCTS,
  type SocialProduct,
} from "@/components/root/social/products";
import { useSocial } from "@/components/root/social/provider";

export const ALL_BRANDS = "all";

/** The brand in `?brand=`, or null when absent or not in the registry. */
export function useBrandParam(): {
  brand: string | null;
  setBrand: (brand: string | null) => void;
} {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params.get("brand");
  const brand =
    raw && SOCIAL_PRODUCTS.some((p) => p.id === raw) ? raw : null;

  const setBrand = useCallback(
    (next: string | null) => {
      const q = new URLSearchParams(params.toString());
      if (next) q.set("brand", next);
      else q.delete("brand");
      const qs = q.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, router, pathname],
  );
  return { brand, setBrand };
}

/** Pickable brands, plus a hidden one only while it still has something to show. */
export function brandsToShow(counts: Record<string, number>): SocialProduct[] {
  return SOCIAL_PRODUCTS.filter((p) => !p.hidden || (counts[p.id] ?? 0) > 0);
}

export function BrandTabs({
  value,
  onChange,
  counts,
  showAll = true,
}: {
  /** A brand id, or null for All. */
  value: string | null;
  onChange: (brand: string | null) => void;
  counts?: Record<string, number>;
  showAll?: boolean;
}) {
  const { t, isRTL } = useSocial();
  const brands = brandsToShow(counts ?? {});
  const total = Object.values(counts ?? {}).reduce((a, n) => a + n, 0);

  const badge = (n: number | undefined) =>
    n === undefined ? null : (
      <span className="bg-background/60 text-muted-foreground rounded-full px-1.5 text-[10px] tabular-nums">
        {n}
      </span>
    );

  return (
    <Tabs
      value={value ?? ALL_BRANDS}
      onValueChange={(v) => onChange(v === ALL_BRANDS ? null : v)}
      dir={isRTL ? "rtl" : "ltr"}
      aria-label={t.brandTabsLabel}
    >
      <TabsList className="h-auto max-w-full flex-wrap justify-start">
        {showAll && (
          <TabsTrigger value={ALL_BRANDS}>
            {t.brandAll}
            {badge(counts ? total : undefined)}
          </TabsTrigger>
        )}
        {brands.map((p) => (
          <TabsTrigger key={p.id} value={p.id}>
            {isRTL ? p.labelAr : p.label}
            {badge(counts ? (counts[p.id] ?? 0) : undefined)}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
