"use client"

import { cn } from "@/lib/utils"

interface PresetButtonProps {
  label: string
  /** Primary, secondary, accent — any CSS colour. */
  colors: [string, string, string]
  isActive: boolean
  onApply: () => void
}

export function PresetButton({
  label,
  colors,
  isActive,
  onApply,
}: PresetButtonProps) {
  const [primary] = colors

  return (
    <button
      type="button"
      aria-pressed={isActive}
      onClick={onApply}
      className={cn(
        "focus-visible:ring-ring flex min-w-0 items-center gap-2.5 rounded-lg border px-3 py-2.5 sm:px-4 transition-shadow outline-none hover:shadow-md focus-visible:ring-2",
        isActive && "ring-foreground ring-2",
      )}
      style={{
        backgroundColor: `color-mix(in oklab, ${primary} 10%, transparent)`,
      }}
    >
      <span className="flex shrink-0 gap-1" aria-hidden>
        {colors.map((color, i) => (
          <span
            key={i}
            className="border-border/50 size-3 rounded-sm border"
            style={{ backgroundColor: color }}
          />
        ))}
      </span>
      {/* The names are English, so on the Arabic page they still clip at the end. */}
      <span dir="auto" className="truncate text-xs font-medium">
        {label}
      </span>
    </button>
  )
}
