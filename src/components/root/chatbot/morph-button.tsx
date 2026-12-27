"use client"

import { cn } from "@/lib/utils"

/**
 * The Kun menu button (machine/src/components/menu/morph-button.tsx), placed inside the panel:
 * two lines that meet in the middle and rotate into an X when open. It is both the opener and the closer.
 */
export function MorphButton({ open, label, onClick }: { open: boolean; label: string; onClick: () => void }) {
  const line = (y: number, deg: number) => (
    <line
      x1={4}
      x2={20}
      y1={y}
      y2={y}
      className="transition-transform duration-200 ease-out motion-reduce:transition-none"
      style={{
        transformOrigin: "12px 12px",
        transform: open ? `rotate(${deg}deg) translateY(${12 - y}px)` : "rotate(0deg) translateY(0px)",
      }}
    />
  )
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      className={cn(
        "absolute start-3 top-3 z-30 inline-flex size-11 items-center justify-center rounded-full text-foreground transition-colors hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-ring lg:start-8 lg:top-8"
      )}
    >
      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="size-6">
        {line(8, 45)}
        {line(16, -45)}
      </svg>
    </button>
  )
}
