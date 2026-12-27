"use client"

import * as React from "react"
import { useTheme } from "next-themes"

import { Skeleton } from "@/components/ui/skeleton"

import {
  DEFAULT_PRESET,
  applyPreset,
  getActivePreset,
  subscribeToPreset,
  type ThemePreset,
} from "./apply"
import { PresetButton } from "./preset-button"

// Kun's own primary, secondary and accent from globals.css. Literal, because
// the live variables already belong to whichever preset is active.
const DEFAULT_COLORS = {
  light: ["oklch(0.205 0 0)", "oklch(0.97 0 0)", "oklch(0.97 0 0)"],
  dark: ["oklch(0.922 0 0)", "oklch(0.269 0 0)", "oklch(0.269 0 0)"],
} satisfies Record<string, [string, string, string]>

const GRID = "grid grid-cols-2 gap-2 sm:grid-cols-3 md:gap-3 lg:grid-cols-4"

export function PresetGallery({ defaultLabel }: { defaultLabel: string }) {
  const { resolvedTheme } = useTheme()
  const active = React.useSyncExternalStore(
    subscribeToPreset,
    getActivePreset,
    () => null,
  )
  const [presets, setPresets] = React.useState<ThemePreset[] | null>(null)

  React.useEffect(() => {
    let mounted = true
    import("./presets").then((m) => {
      if (mounted) setPresets(m.presets)
    })
    return () => {
      mounted = false
    }
  }, [])

  if (!presets) {
    return (
      <div className={GRID}>
        {Array.from({ length: 16 }, (_, i) => (
          <Skeleton key={i} className="h-10 rounded-lg" />
        ))}
      </div>
    )
  }

  const mode = resolvedTheme === "dark" ? "dark" : "light"

  return (
    <div className={GRID}>
      <PresetButton
        label={defaultLabel}
        colors={DEFAULT_COLORS[mode]}
        isActive={active === DEFAULT_PRESET}
        onApply={() => applyPreset(null)}
      />
      {presets.map((preset) => {
        const styles = { ...preset.light, ...preset[mode] }
        return (
          <PresetButton
            key={preset.name}
            label={preset.label}
            colors={[
              styles.primary ?? "transparent",
              styles.secondary ?? "transparent",
              styles.accent ?? "transparent",
            ]}
            isActive={active === preset.name}
            onApply={() => applyPreset(preset)}
          />
        )
      })}
    </div>
  )
}
