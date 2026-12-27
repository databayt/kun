"use client"

import { useState } from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { Check, Download, FileText, Globe, Minimize2, Plus, Settings, SquarePen, WandSparkles } from "lucide-react"

import { fontRubik, fontSans } from "@/components/atom/fonts"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

import { useChatText } from "./use-chat-text"

const row = "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-start text-[15px] transition-colors hover:bg-muted"
// Portaled to <body>, outside the [lang] wrapper, so the popovers set the page's font themselves.
const panel = (locale: "ar" | "en") =>
  cn("z-[10001] w-64 max-w-[calc(100vw-2rem)] rounded-2xl p-1.5", locale === "ar" ? fontRubik.className : fontSans.className)
const iconBtn = "flex size-10 shrink-0 items-center justify-center rounded-full transition-colors"

/** Kun's `+`: a popover of honest actions. It rotates 45 degrees while open. */
export function PlusMenu({ onInsert }: { onInsert: (text: string) => void }) {
  const { t, locale, dir } = useChatText()
  const f = t.full
  const pathname = usePathname() ?? ""
  // A docs page the person is reading; the assistant can open it by this path.
  const page = /^\/(en|ar)\/docs\/./.test(pathname) ? pathname : null
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={f.plus}
          title={f.plus}
          className={cn(iconBtn, "text-foreground hover:bg-muted", open && "bg-muted")}
        >
          <Plus className={cn("size-6 transition-transform", open && "rotate-45")} strokeWidth={1.5} aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={14}
        collisionPadding={16}
        dir={dir}
        className={panel(locale)}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        {page && (
          <button
            type="button"
            className={row}
            onClick={() => {
              setOpen(false)
              onInsert(f.askPagePrompt.replace("{page}", page))
            }}
          >
            <FileText className="size-4 text-muted-foreground" aria-hidden />
            {f.askPage}
          </button>
        )}
        <button
          type="button"
          className={row}
          onClick={() => {
            setOpen(false)
            onInsert(f.findKeywordPrompt)
          }}
        >
          <WandSparkles className="size-4 text-muted-foreground" aria-hidden />
          {f.findKeyword}
        </button>
        <Link href={`/${locale}/download`} className={row} onClick={() => setOpen(false)}>
          <Download className="size-4 text-muted-foreground" aria-hidden />
          {f.download}
        </Link>
      </PopoverContent>
    </Popover>
  )
}

/** Kun's settings gear: language, new chat, exit full screen. The gear holds the send button's slot while the box is empty (Kun's composer): black and round, like send. */
export function SettingsMenu({ onNewChat, onExitFull }: { onNewChat: () => void; onExitFull: () => void }) {
  const { t, locale, dir } = useChatText()
  const f = t.full
  const router = useRouter()
  const pathname = usePathname() ?? ""
  const [open, setOpen] = useState(false)

  const switchTo = (target: "ar" | "en") => {
    setOpen(false)
    if (target === locale) return
    // Docs are generated under /en only, so switching from a docs page goes home instead of to a 404.
    const next = /^\/(en|ar)\/docs(\/|$)/.test(pathname) ? `/${target}` : pathname.replace(new RegExp(`^/${locale}(?=/|$)`), `/${target}`)
    // The chat may remount under the new locale: ask it to reopen full screen.
    try {
      sessionStorage.setItem("kun-chat-full", "1")
    } catch {}
    router.replace(next === pathname ? `/${target}` : next)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={f.settings}
          title={f.settings}
          className={cn(
            iconBtn,
            "bg-foreground text-background hover:bg-foreground/85",
            open && "bg-foreground/85"
          )}
        >
          <Settings className="size-5" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={14}
        collisionPadding={16}
        dir={dir}
        className={panel(locale)}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <p className="flex items-center gap-2.5 px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground">
          <Globe className="size-4" aria-hidden />
          {f.language}
        </p>
        {(["ar", "en"] as const).map((l) => (
          <button key={l} type="button" role="menuitemradio" aria-checked={l === locale} className={row} onClick={() => switchTo(l)}>
            <span className="flex-1">{f.languages[l]}</span>
            {l === locale && <Check className="size-4 text-muted-foreground" aria-hidden />}
          </button>
        ))}
        <hr className="my-1.5 border-border/60" />
        <button
          type="button"
          className={row}
          onClick={() => {
            setOpen(false)
            onNewChat()
          }}
        >
          <SquarePen className="size-4 text-muted-foreground" aria-hidden />
          {t.newChat}
        </button>
        <button
          type="button"
          className={row}
          onClick={() => {
            setOpen(false)
            onExitFull()
          }}
        >
          <Minimize2 className="size-4 text-muted-foreground" aria-hidden />
          {t.exitFullScreen}
        </button>
      </PopoverContent>
    </Popover>
  )
}
