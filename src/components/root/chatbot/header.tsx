import * as DialogPrimitive from "@radix-ui/react-dialog"

import { cn } from "@/lib/utils"

/**
 * The chat bar: ☰ at the start with the name beside it, new chat, full screen
 * and close at the end. In full screen (`bare`) there is no bar at all: only a
 * visually-hidden title (the Kun mega menu button lives in the panel).
 */
export function ChatHeader({
  title,
  start,
  end,
  bare = false,
}: {
  title: string
  start?: React.ReactNode
  end?: React.ReactNode
  bare?: boolean
}) {
  // Full screen: no bar, no title text. The dialog keeps a hidden title for screen readers.
  if (bare) return <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
  return (
    <header className={cn("z-10 flex h-12 shrink-0 items-center gap-1 px-2", "border-b border-border bg-background")}>
      <div className="flex shrink-0 items-center gap-0.5">{start}</div>
      <DialogPrimitive.Title className="min-w-0 flex-1 truncate px-2 text-sm font-semibold text-foreground">{title}</DialogPrimitive.Title>
      <div className="flex shrink-0 items-center gap-0.5">{end}</div>
    </header>
  )
}

/** The round icon buttons the bar holds. */
export const headerButton =
  "flex size-9 items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40 [&_svg]:size-[18px]"

/** ☰: the marketing site's menu icon — two equal 16×2px bars in a 16px box, centred in the button. */
export function MenuGlyph({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("relative block size-4", className)}>
      <span className="absolute start-0 top-1 block h-0.5 w-4 bg-foreground" />
      <span className="absolute start-0 top-2.5 block h-0.5 w-4 bg-foreground" />
    </span>
  )
}
