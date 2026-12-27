"use client"

import { useState } from "react"
import { Download, Info, WandSparkles, Workflow, X, type LucideIcon } from "lucide-react"

import { cn } from "@/lib/utils"

import { useChatText } from "./use-chat-text"

type Key = "what" | "install" | "keyword" | "pipeline"

const ICONS: Record<Key, LucideIcon> = {
  what: Info,
  install: Download,
  keyword: WandSparkles,
  pipeline: Workflow,
}

const keys: Key[] = ["what", "install", "keyword", "pipeline"]

/**
 * Exactly four starter cards: what Kun is, installing it, keywords, the pipeline.
 * Popup: a 2x2 grid of tinted cards. Full: the Kun option list. A tap sends a
 * ready-made request.
 */
export function Suggestions({
  onPick,
  disabled,
  variant,
}: {
  onPick: (text: string) => void
  disabled?: boolean
  variant: "popup" | "full"
}) {
  const { t } = useChatText()
  // Options cleared with the x: gone for this visit.
  const [cleared, setCleared] = useState<Key[]>([])

  if (variant === "full") {
    const shown = keys.filter((k) => !cleared.includes(k))
    if (shown.length === 0) return null
    return (
      <ul className="flex w-full flex-col">
        {shown.map((k) => {
          const Icon = ICONS[k]
          return (
            <li key={k} className="group flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onPick(t.suggest[k].text)}
                disabled={disabled}
                className="flex min-w-0 flex-1 items-center gap-4 px-2 py-3.5 text-start text-[17px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
              >
                <Icon className="size-5 shrink-0" strokeWidth={1.5} aria-hidden />
                <span className="min-w-0 truncate">{t.suggest[k].title}</span>
              </button>
              <button
                type="button"
                onClick={() => setCleared((c) => [...c, k])}
                aria-label={`${t.clear}: ${t.suggest[k].title}`}
                className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
              >
                <X className="size-4" aria-hidden />
              </button>
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <ul className={cn("grid grid-cols-2 gap-2")}>
      {keys.map((k) => {
        const Icon = ICONS[k]
        return (
          <li key={k} className="contents">
            <button
              type="button"
              onClick={() => onPick(t.suggest[k].text)}
              disabled={disabled}
              className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2.5 text-start text-xs transition-colors hover:bg-muted/80 disabled:opacity-50"
            >
              <Icon className="size-[15px] shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0">{t.suggest[k].title}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
