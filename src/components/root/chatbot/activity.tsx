"use client"

import { useEffect, useState } from "react"
import { Check, Loader2, X } from "lucide-react"

import type { ChatStep } from "./types"
import { useChatText } from "./use-chat-text"

const NAMES = ["search_docs", "read_doc"] as const
type Names = (typeof NAMES)[number]
const known = (n: string): n is Names => (NAMES as readonly string[]).includes(n)

/** The steps of a finished turn, one grey line each — a step with no row did not happen. */
export function Steps({ steps }: { steps?: ChatStep[] }) {
  const { t } = useChatText()
  if (!steps?.length) return null
  return (
    <ul className="space-y-1 text-[13px] text-muted-foreground" aria-label={t.working}>
      {steps.map((s, i) => (
        <li key={i} className="flex items-center gap-1.5">
          {s.ok ? <Check className="size-3.5" aria-hidden /> : <X className="size-3.5" aria-hidden />}
          <span>
            {known(s.name) ? t.steps[s.name] : s.name}
            {!s.ok && ` — ${t.steps.failed}`}
          </span>
        </li>
      ))}
    </ul>
  )
}

/**
 * The turn running now: the steps as they arrive, then a line that claims no
 * action ("Weighing it up…", rotating every 2.5 s). Screen readers hear "Working" once.
 */
export function Working({ live }: { live: { name: string; state: "running" | "done" | "failed" }[] }) {
  const { t } = useChatText()
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 2500)
    return () => clearInterval(id)
  }, [])
  return (
    <li className="space-y-1.5 text-[13px] text-muted-foreground">
      <span className="sr-only" role="status">
        {t.working}
      </span>
      {live.map((s, i) => (
        <div key={i} className="flex items-center gap-1.5">
          {s.state === "running" ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : s.state === "done" ? (
            <Check className="size-3.5" aria-hidden />
          ) : (
            <X className="size-3.5" aria-hidden />
          )}
          <span className={s.state === "running" ? "animate-pulse" : undefined}>
            {known(s.name) ? (s.state === "running" ? t.steps.running[s.name] : t.steps[s.name]) : s.name}
          </span>
        </div>
      ))}
      <p aria-hidden className="text-clay">
        {t.steps.thinking[tick % t.steps.thinking.length]}
      </p>
    </li>
  )
}
