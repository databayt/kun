"use client"

import { cn } from "@/lib/utils"

import { useChatText } from "./use-chat-text"

/**
 * The empty chat. Popup: a left-aligned greeting at the bottom of the card,
 * the starter cards under it. Full: the Kun desktop heading, centred and large.
 */
export function Welcome({ variant }: { variant: "popup" | "full" }) {
  const { t, locale } = useChatText()
  if (variant === "full") {
    return (
      <h2
        className={cn(
          "text-balance text-center font-bold leading-snug text-foreground",
          locale === "ar" ? "text-3xl sm:text-4xl" : "text-xl tracking-tight sm:text-2xl"
        )}
      >
        {t.greeting}
      </h2>
    )
  }
  return (
    <div className="space-y-1 px-1">
      <h2 className="text-base font-semibold text-foreground">{t.greeting}</h2>
      <p className="text-xs text-muted-foreground">{t.greetingSub}</p>
    </div>
  )
}
