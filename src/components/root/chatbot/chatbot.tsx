"use client"

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import Link from "next/link"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { ArrowDown, Maximize2, Minimize2, SquarePen, X } from "lucide-react"

import { fontRubik, fontSans } from "@/components/atom/fonts"
import { cn } from "@/lib/utils"

import { Steps, Working } from "./activity"
import { ChatsSheet } from "./chats-sheet"
import { Composer } from "./composer"
import { Launcher } from "./launcher"
import { FullMenu } from "./full-menu"
import { ChatHeader, headerButton, MenuGlyph } from "./header"
import { MorphButton } from "./morph-button"
import { Suggestions } from "./suggestions"
import { AgentTurn, PastAgentTurn, Prose, TurnActions, UserTurn } from "./turn"
import { useChat } from "./use-chat"
import { useChatText } from "./use-chat-text"
import { useStickToBottom } from "./use-stick-to-bottom"
import { Welcome } from "./welcome"

/**
 * The Kun assistant, ported from seek's chatbot block: a round launcher at the end corner opens a floating
 * card (a modal on phones; the header toggle makes it full screen). Anything can open it with
 * `window.dispatchEvent(new Event("open-chatbot"))`; pass
 * `new CustomEvent("open-chatbot", { detail: { full: true } })` to open it full
 * screen (the site header's "Ask Kun" pill does). The chat, its saved
 * threads and its tool steps live in this folder; the model, the tools and the
 * monthly cap live in `src/lib/chatbot`. When the assistant is unavailable the
 * panel says so and points to the docs.
 */
export function Chatbot() {
  const { t, locale, dir } = useChatText()
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  // Bumped each time something asks for full screen; the panel may mount after the event.
  const [fullAsk, setFullAsk] = useState(0)

  useEffect(() => {
    const show = (e: Event) => {
      const detail = (e as CustomEvent<{ full?: boolean } | null>).detail
      if (detail?.full) setFullAsk((n) => n + 1)
      setMounted(true)
      setOpen(true)
    }
    window.addEventListener("open-chatbot", show)
    // A language switch from the full-screen settings remounts the page: reopen full screen.
    try {
      if (sessionStorage.getItem("kun-chat-full")) {
        sessionStorage.removeItem("kun-chat-full")
        window.dispatchEvent(new CustomEvent("open-chatbot", { detail: { full: true } }))
      }
    } catch {}
    return () => window.removeEventListener("open-chatbot", show)
  }, [])

  const close = useCallback(() => setOpen(false), [])

  return (
    <>
      {mounted && <ChatPanel open={open} onClose={close} fullAsk={fullAsk} />}
      <Launcher
        hidden={open}
        label={open ? t.close : t.open}
        dir={dir}
        locale={locale}
        onOpen={() => {
          setMounted(true)
          setOpen(true)
        }}
      />
    </>
  )
}

const subscribePhone = (cb: () => void) => {
  const mq = window.matchMedia("(max-width: 639px)")
  mq.addEventListener("change", cb)
  return () => mq.removeEventListener("change", cb)
}

/** Below `sm`: the panel is a full-height modal instead of a floating card. */
function useIsPhone() {
  return useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia("(max-width: 639px)").matches,
    () => false
  )
}

function ChatPanel({
  open,
  onClose,
  fullAsk,
}: {
  open: boolean
  onClose: () => void
  fullAsk: number
}) {
  const { t, locale, dir } = useChatText()
  const phone = useIsPhone()
  const chat = useChat(locale)
  const [menu, setMenu] = useState(false)
  const [expanded, setExpanded] = useState(fullAsk > 0)
  // A new full-screen ask expands the panel (adjusted during render, not in an effect).
  const [seenAsk, setSeenAsk] = useState(fullAsk)
  if (fullAsk !== seenAsk) {
    setSeenAsk(fullAsk)
    setExpanded(true)
  }
  const { ref: scrollRef, onScroll, away, scrollToBottom } = useStickToBottom(`${chat.turns.length}:${chat.live.length}:${chat.busy}`)
  const restored = useRef(false)

  // On first open: reopen this browser's last chat.
  const { restore } = chat
  useEffect(() => {
    if (!open || restored.current) return
    restored.current = true
    void restore()
  }, [open, restore])

  const lastAssistant = [...chat.turns].reverse().find((x) => x.role === "assistant")
  const empty = chat.turns.length === 0 && !chat.busy
  const full = expanded && !phone
  const welcomeScreen = empty && !chat.problem

  const problemText = chat.problem && chat.problem !== "unavailable" ? t.problems[chat.problem] : null

  const composer = (
    <>
      <Composer
        onSend={chat.send}
        busy={chat.busy}
        restore={chat.lost}
        autoFocus={open && !phone}
        variant={full ? "full" : "popup"}
        onNewChat={() => {
          chat.reset()
          setMenu(false)
        }}
        onExitFull={() => setExpanded(false)}
      />
    </>
  )
  const suggestions = (
    <Suggestions onPick={(text) => void chat.send(text)} disabled={chat.busy} variant={full ? "full" : "popup"} />
  )

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && onClose()} modal={phone}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          dir={dir}
          data-chatbot-panel
          aria-describedby={undefined}
          onInteractOutside={(e) => {
            // The page behind a desktop card stays usable.
            if (!phone) e.preventDefault()
          }}
          onEscapeKeyDown={(e) => {
            // Escape closes the chats drawer first, then the panel.
            if (menu) {
              e.preventDefault()
              setMenu(false)
            }
          }}
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            // A phone keyboard popping up on open hides half the welcome.
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            // The launcher remounts once the panel is gone; while it sits in the header pill, focus the pill.
            requestAnimationFrame(() => {
              const launcher = document.querySelector<HTMLElement>("[data-chat-button]")
              const target = launcher?.dataset.phase === "docked" ? document.querySelector<HTMLElement>("[data-chat-dock]") : launcher
              target?.focus()
            })
          }}
          className={cn(
            // `transform-gpu` makes the panel the containing block, so the chats sheet's overlay stays inside it. Keep it.
            "flex transform-gpu flex-col overflow-hidden bg-background text-foreground outline-none",
            // The panel is portaled out of the [lang] wrapper, so it sets the page's font itself.
            locale === "ar" ? fontRubik.className : fontSans.className,
            "transition-[opacity,scale] duration-200 ease-out starting:scale-95 starting:opacity-0 motion-reduce:transition-none",
            phone
              ? "fixed inset-x-0 top-0 z-[10000] h-dvh"
              : expanded
                ? "fixed inset-0 z-[9999] h-dvh w-full rounded-none border-0"
                : cn(
                    "fixed end-4 bottom-4 z-[9999] h-[min(640px,calc(100dvh-2rem))] w-[400px] rounded-2xl border border-border shadow-lg",
                    dir === "rtl" ? "origin-bottom-left" : "origin-bottom-right"
                  )
          )}
        >
          <DialogPrimitive.Description className="sr-only">{t.greetingSub}</DialogPrimitive.Description>
          {full ? (
            <>
              <ChatHeader title={t.title} bare />
              <MorphButton open={menu} label={menu ? t.full.menuClose : t.full.menuOpen} onClick={() => setMenu((v) => !v)} />
              {!menu && (
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  className="absolute start-[3.75rem] top-3 z-30 flex h-11 items-center text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:underline lg:start-[5.25rem] lg:top-8"
                >
                  {t.back}
                </button>
              )}
            </>
          ) : (
            <ChatHeader
              title={t.title}
              bare={full}
              start={
                <button type="button" onClick={() => setMenu(true)} aria-label={t.menu} title={t.menu} className={headerButton}>
                  <MenuGlyph />
                </button>
              }
              end={
                <>
                  <button
                    type="button"
                    onClick={() => {
                      chat.reset()
                      setMenu(false)
                    }}
                    aria-label={t.newChat}
                    title={t.newChat}
                    className={headerButton}
                  >
                    <SquarePen aria-hidden />
                  </button>
                  {!phone && (
                    <button
                      type="button"
                      onClick={() => setExpanded((v) => !v)}
                      aria-label={expanded ? t.exitFullScreen : t.fullScreen}
                      title={expanded ? t.exitFullScreen : t.fullScreen}
                      aria-pressed={expanded}
                      className={headerButton}
                    >
                      {expanded ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
                    </button>
                  )}
                  <button type="button" onClick={onClose} aria-label={t.close} title={t.close} className={headerButton}>
                    <X aria-hidden />
                  </button>
                </>
              }
            />
          )}

          <div
            ref={scrollRef}
            onScroll={onScroll}
            className={cn("relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain", full ? "px-0 py-0" : "px-3 py-4")}
          >
            {welcomeScreen ? (
              full ? (
                <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col items-center justify-center gap-8 px-6 pb-[12vh] pt-8 lg:px-10 lg:pt-12">
                  <Welcome variant="full" />
                  {composer}
                  {suggestions}
                </div>
              ) : (
                <div className="flex min-h-full flex-1 flex-col justify-end gap-4">
                  <Welcome variant="popup" />
                  {suggestions}
                </div>
              )
            ) : (
              <ul
                data-expanded={full}
                className={cn("group/list space-y-5", full && "mx-auto w-full max-w-3xl space-y-7 px-6 pt-6 lg:px-10 lg:pt-8")}
              >
                {chat.turns.map((turn) =>
                  turn.role === "user" ? (
                    <UserTurn key={turn.id} text={turn.text} />
                  ) : turn.id === lastAssistant?.id ? (
                    <AgentTurn key={turn.id} steps={<Steps steps={turn.steps} />}>
                      <Prose text={turn.text} />
                      {!chat.busy && <TurnActions text={turn.text} messageId={turn.id} initial={turn.feedback} />}
                    </AgentTurn>
                  ) : (
                    <PastAgentTurn key={turn.id} text={turn.text} />
                  )
                )}
                {chat.busy && <Working live={chat.live} />}
              </ul>
            )}
            {chat.problem === "unavailable" && (
              <div className={cn(full && "mx-auto w-full max-w-3xl px-6 lg:px-10")}>
                <Unavailable />
              </div>
            )}
            {problemText && (
              <p role="alert" className="mt-4 text-center text-sm text-muted-foreground">
                {problemText}
              </p>
            )}
            {away && (
              <button
                type="button"
                onClick={() => scrollToBottom()}
                aria-label={t.scrollDown}
                className="sticky bottom-2 mx-auto mt-auto flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-background shadow-md"
              >
                <ArrowDown className="size-4" aria-hidden />
              </button>
            )}
          </div>

          {!(full && welcomeScreen) && (
            <div
              className={cn(
                "mx-auto w-full shrink-0 pb-[max(env(safe-area-inset-bottom),12px)] pt-1",
                full ? "max-w-3xl px-6 lg:px-10" : "px-3"
              )}
            >
              {composer}
            </div>
          )}

          {full ? (
            menu && (
              <FullMenu
                activeId={chat.threadId}
                onNewChat={() => {
                  chat.reset()
                  setMenu(false)
                }}
                onOpenChat={(id) => {
                  void chat.open(id)
                  setMenu(false)
                }}
                onExitFull={() => {
                  setMenu(false)
                  setExpanded(false)
                }}
                onClosePanel={onClose}
                onDeleted={(id) => {
                  if (id === chat.threadId) chat.reset()
                }}
              />
            )
          ) : (
            <ChatsSheet
              open={menu}
              onClose={() => setMenu(false)}
              activeId={chat.threadId}
              onOpenChat={(id) => {
                void chat.open(id)
                setMenu(false)
              }}
              onNewChat={() => {
                chat.reset()
                setMenu(false)
              }}
              onDeleted={(id) => {
                if (id === chat.threadId) chat.reset()
              }}
            />
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

/** The fallback: the model is off (no key, the monthly cap, an API error) — the docs still work. */
function Unavailable() {
  const { t } = useChatText()
  return (
    <div role="alert" className="mt-4 space-y-3 rounded-2xl bg-muted p-4 text-sm">
      <p>{t.unavailable}</p>
      <div className="flex flex-wrap gap-2">
        <Link href={`/en/docs`} className="inline-flex h-9 items-center rounded-full bg-foreground px-4 font-medium text-background">
          {t.unavailableDocs}
        </Link>
        <Link href={`/en/docs/keywords`} className="inline-flex h-9 items-center rounded-full border border-border px-4 font-medium">
          {t.unavailableKeywords}
        </Link>
      </div>
    </div>
  )
}
