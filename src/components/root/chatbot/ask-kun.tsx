"use client"

import Image from "next/image"

import { cn } from "@/lib/utils"

import { useChatText } from "./use-chat-text"

/**
 * The site header's way in: opens the assistant full screen. It is also the launcher's dock:
 * the robot sits here until the page scrolls (see launcher.tsx). On phones it is the robot alone.
 */
export function AskKun({ className }: { className?: string }) {
  const { t } = useChatText()
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent("open-chatbot", { detail: { full: true } }))}
      data-chat-dock
      aria-label={t.ask}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        "max-md:size-9 max-md:justify-center max-md:bg-transparent max-md:px-0 max-md:text-foreground max-md:hover:bg-muted",
        className
      )}
    >
      <Image
        src="/robot.png"
        alt=""
        width={20}
        height={20}
        aria-hidden
        data-chat-dock-icon
        className="size-5 object-contain max-md:size-6 dark:invert md:invert md:dark:invert-0"
      />
      <span className="max-md:sr-only">{t.ask}</span>
    </button>
  )
}
