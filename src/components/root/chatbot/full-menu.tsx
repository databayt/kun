"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"

import { cn } from "@/lib/utils"

import { groupChats } from "./chat-list"
import { fetchChats } from "./chats-sheet"
import type { ChatListView, ChatRow } from "./types"
import { useChatText } from "./use-chat-text"

/** Kun's menu item (machine/src/components/menu/departments.tsx). */
const item =
  "relative block whitespace-nowrap py-1 text-start text-lg font-semibold leading-tight tracking-tight outline-none transition-colors focus-visible:underline focus-visible:underline-offset-4 lg:text-xl"

/** The white highlighter mark behind the current item. */
function Label({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span className="relative inline-block">
      {on && <span aria-hidden className="absolute -inset-x-px bottom-[20%] top-[21%] bg-background" />}
      <span className="relative">{children}</span>
    </span>
  )
}

const tone = (on: boolean) => (on ? "text-foreground" : "text-muted-foreground hover:text-foreground")

/**
 * The full-screen mega menu, drawn inside the panel (Kun's menu): a muted layer that fades and lifts in,
 * a sidebar column of big text links, and the recent chats as the work area. Mounted only while open.
 * Esc is handled by the panel (it closes this first); Tab stays inside.
 */
export function FullMenu({
  activeId,
  onNewChat,
  onOpenChat,
  onExitFull,
  onClosePanel,
  onDeleted,
}: {
  activeId: string | null
  onNewChat: () => void
  onOpenChat: (id: string) => void
  onExitFull: () => void
  onClosePanel: () => void
  onDeleted: (id: string) => void
}) {
  const { t, locale, dir } = useChatText()
  const f = t.full
  const s = t.chats
  const root = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [data, setData] = useState<ChatListView | null>(null)
  const [failed, setFailed] = useState(false)
  const [reloads, setReloads] = useState(0)
  const [confirming, setConfirming] = useState<string | null>(null)

  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setVisible(true)))
    root.current?.focus({ preventScroll: true })
    return () => cancelAnimationFrame(id)
  }, [])

  useEffect(() => {
    let live = true
    void fetchChats().then((next) => {
      if (!live) return
      setFailed(!next)
      if (next) setData(next)
    })
    return () => {
      live = false
    }
  }, [reloads])

  const remove = async (id: string) => {
    setConfirming(null)
    setData((d) => (d ? { ...d, chats: d.chats.filter((c) => c.id !== id) } : d))
    const res = await fetch(`/api/chatbot/chats/${id}`, {
      method: "DELETE",
    }).catch(() => null)
    if (!res?.ok) setReloads((n) => n + 1)
    else onDeleted(id)
  }

  const groups = useMemo(() => groupChats(data?.chats ?? []), [data])

  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !root.current) return
    const items = Array.from(root.current.querySelectorAll<HTMLElement>("a[href],button:not([disabled])"))
    if (items.length === 0) return
    const i = items.indexOf(document.activeElement as HTMLElement)
    const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : i === items.length - 1 ? 0 : i + 1
    e.preventDefault()
    items[next]?.focus()
  }

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={f.menuTitle}
      dir={dir}
      tabIndex={-1}
      onKeyDown={trap}
      className={cn(
        "absolute inset-0 z-20 flex flex-col overflow-y-auto overscroll-contain bg-muted text-foreground outline-none transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none",
        visible ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0"
      )}
    >
      <nav
        aria-label={f.menuTitle}
        className="flex w-full flex-1 flex-col justify-center gap-8 pb-4 ps-[26px] pe-6 pt-[max(4.5rem,calc(env(safe-area-inset-top)+3.75rem))] lg:grid lg:grid-cols-[12rem_minmax(0,1fr)] lg:content-start lg:items-start lg:gap-x-28 lg:ps-[46px] lg:pe-16 lg:pb-32 lg:pt-32"
      >
        <div className="lg:w-36">
          <ul className="flex flex-col gap-1">
            <li>
              <button type="button" onClick={onNewChat} className={cn(item, tone(false))}>
                <Label on={false}>{t.newChat}</Label>
              </button>
            </li>
            <li>
              <span aria-current="page" className={cn(item, tone(true))}>
                <Label on>{s.title}</Label>
              </span>
            </li>
          </ul>
          <hr className="my-4 border-foreground/10" />
          <ul className="flex flex-col gap-1">
            <li>
              <button type="button" onClick={onExitFull} className={cn(item, tone(false))}>
                <Label on={false}>{t.exitFullScreen}</Label>
              </button>
            </li>
            <li>
              <button type="button" onClick={onClosePanel} className={cn(item, tone(false))}>
                <Label on={false}>{f.close}</Label>
              </button>
            </li>
          </ul>
          <hr className="my-4 border-foreground/10" />
          <ul className="flex flex-col gap-1">
            <li>
              <Link href={`/en/docs`} onClick={onClosePanel} className={cn(item, tone(false))}>
                <Label on={false}>{f.docs}</Label>
              </Link>
            </li>
            <li>
              <Link href={`/${locale}/download`} onClick={onClosePanel} className={cn(item, tone(false))}>
                <Label on={false}>{f.download}</Label>
              </Link>
            </li>
          </ul>
        </div>

        <div className="flex min-w-0 flex-col gap-10">
          <p className="sr-only">{s.description}</p>
          {!data && !failed && <p className="text-sm text-muted-foreground">…</p>}
          {failed && !data && (
            <p className="text-sm text-muted-foreground">
              {s.error}{" "}
              <button
                type="button"
                onClick={() => setReloads((n) => n + 1)}
                className="font-medium text-foreground underline underline-offset-4"
              >
                {s.retry}
              </button>
            </p>
          )}
          {data && data.chats.length === 0 && <p className="text-sm text-muted-foreground">{s.empty}</p>}
          {groups.map(({ group, rows }) => (
            <section key={group} className="">
              <h3 className="mb-2 text-xs font-medium text-muted-foreground/70">{s.groups[group]}</h3>
              <ul className="flex flex-col gap-1">
                {rows.map((chat) => (
                  <ChatItem
                    key={chat.id}
                    chat={chat}
                    active={chat.id === activeId}
                    confirming={confirming === chat.id}
                    onOpen={() => onOpenChat(chat.id)}
                    onAsk={() => setConfirming(chat.id)}
                    onCancel={() => setConfirming(null)}
                    onDelete={() => void remove(chat.id)}
                  />
                ))}
              </ul>
            </section>
          ))}
          {data && !data.signedIn && (
            <p className="text-xs leading-5 text-muted-foreground">
              {s.deviceOnly}{" "}
              <Link href={`/${locale}/login`} onClick={onClosePanel} className="font-medium text-foreground underline underline-offset-4">
                {s.signIn}
              </Link>
            </p>
          )}
        </div>
      </nav>
    </div>
  )
}

function ChatItem({
  chat,
  active,
  confirming,
  onOpen,
  onAsk,
  onCancel,
  onDelete,
}: {
  chat: ChatRow
  active: boolean
  confirming: boolean
  onOpen: () => void
  onAsk: () => void
  onCancel: () => void
  onDelete: () => void
}) {
  const { t } = useChatText()
  const s = t.chats
  if (confirming) {
    return (
      <li className="flex items-center gap-4 py-1 text-sm">
        <span className="text-muted-foreground">{s.deleteConfirm}</span>
        <button type="button" onClick={onDelete} className="font-medium text-destructive hover:underline">
          {s.delete}
        </button>
        <button type="button" autoFocus onClick={onCancel} className="text-muted-foreground hover:text-foreground">
          {s.cancel}
        </button>
      </li>
    )
  }
  return (
    <li className="group flex min-w-0 items-center gap-4">
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? "page" : undefined}
        className={cn(item, "min-w-0 truncate", tone(active))}
      >
        <Label on={active}>
          <span dir="auto">{chat.title ?? t.newChat}</span>
        </Label>
      </button>
      <button
        type="button"
        onClick={onAsk}
        aria-label={`${s.delete}: ${chat.title ?? t.newChat}`}
        className="shrink-0 text-sm text-muted-foreground transition-opacity hover:text-foreground focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100"
      >
        {s.delete}
      </button>
    </li>
  )
}
