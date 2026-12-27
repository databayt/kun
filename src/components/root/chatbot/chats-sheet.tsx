"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Loader2, MoreHorizontal, SquarePen } from "lucide-react"

import { cn } from "@/lib/utils"

import { groupChats } from "./chat-list"
import type { ChatListView, ChatRow } from "./types"
import { useChatText } from "./use-chat-text"

export async function fetchChats(before?: string): Promise<ChatListView | null> {
  const res = await fetch(`/api/chatbot/chats${before ? `?before=${encodeURIComponent(before)}` : ""}`, { cache: "no-store" }).catch(
    () => null
  )
  return res?.ok ? ((await res.json()) as ChatListView) : null
}

/**
 * The ☰ drawer, drawn inside the chat panel (no sheet on a sheet): the name in
 * large bold type, this person's chats under bold day heads, inline delete
 * after a "Delete this chat?", and a floating black "✎ Chat" pill for a new
 * chat. Anonymous chats live in this browser, and the footer says so with a
 * way to sign in and keep them everywhere.
 */
export function ChatsSheet({
  open,
  onClose,
  activeId,
  onOpenChat,
  onNewChat,
  onDeleted,
}: {
  open: boolean
  onClose: () => void
  activeId: string | null
  onOpenChat: (id: string) => void
  onNewChat: () => void
  /** A deleted chat that is the one on screen must give way to a new one. */
  onDeleted?: (id: string) => void
}) {
  const { t, locale } = useChatText()
  const s = t.chats
  const [data, setData] = useState<ChatListView | null>(null)
  const [failed, setFailed] = useState(false)
  const [more, setMore] = useState(false)
  const [reloads, setReloads] = useState(0)

  // Fresh on every open; the last list shows meanwhile.
  useEffect(() => {
    if (!open) return
    let live = true
    void fetchChats().then((next) => {
      if (!live) return
      setFailed(!next)
      if (next) setData(next)
    })
    return () => {
      live = false
    }
  }, [open, reloads])

  const loadMore = async (before: string) => {
    setMore(true)
    const next = await fetchChats(before)
    if (next) setData((prev) => (prev ? { ...next, chats: [...prev.chats, ...next.chats] } : next))
    setMore(false)
  }

  const remove = async (id: string) => {
    setData((d) => (d ? { ...d, chats: d.chats.filter((c) => c.id !== id) } : d))
    const res = await fetch(`/api/chatbot/chats/${id}`, {
      method: "DELETE",
    }).catch(() => null)
    if (!res?.ok) setReloads((n) => n + 1)
    else onDeleted?.(id)
  }

  const groups = useMemo(() => groupChats(data?.chats ?? []), [data])

  if (!open) return null
  return (
    <div className="absolute inset-0 z-20 flex">
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={s.title}
        className="relative flex h-full w-[88%] max-w-[360px] flex-col border-e border-border bg-background shadow-lg"
      >
        <div className="flex h-16 shrink-0 items-center px-5 pt-2">
          <Link href={`/${locale}`} className="text-[28px] font-bold tracking-tight text-foreground">
            {t.name}
          </Link>
        </div>
        <p className="sr-only">{s.description}</p>

        <nav aria-label={s.title} className="flex-1 overflow-y-auto overscroll-contain px-2 pb-28">
          {!data && !failed && (
            <ul aria-hidden className="space-y-2 px-3 pt-5">
              {[70, 55, 80, 45].map((w) => (
                <li key={w} className="h-4 animate-pulse rounded bg-muted" style={{ width: `${w}%` }} />
              ))}
            </ul>
          )}
          {failed && !data && (
            <p className="px-3 pt-5 text-sm text-muted-foreground">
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
          {data && data.chats.length === 0 && <p className="px-3 pt-5 text-sm text-muted-foreground">{s.empty}</p>}

          {groups.map(({ group, rows }) => (
            <section key={group} className="pt-6">
              <h3 className="px-3 pb-2 text-[17px] font-semibold text-foreground">{s.groups[group]}</h3>
              <ul className="list-none">
                {rows.map((chat) => (
                  <ChatRowItem
                    key={chat.id}
                    chat={chat}
                    active={chat.id === activeId}
                    onOpen={() => onOpenChat(chat.id)}
                    onDelete={() => void remove(chat.id)}
                  />
                ))}
              </ul>
            </section>
          ))}

          {data?.next && (
            <button
              type="button"
              onClick={() => void loadMore(data.next!)}
              disabled={more}
              className="mx-3 mt-3 flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              {more && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
              {s.more}
            </button>
          )}
        </nav>

        <div className="pointer-events-none relative h-0 shrink-0">
          <button
            type="button"
            onClick={onNewChat}
            className="pointer-events-auto absolute bottom-5 end-5 flex h-14 items-center gap-2.5 rounded-full bg-foreground px-6 text-[17px] font-medium text-background shadow-lg transition-transform active:scale-95"
          >
            <SquarePen className="size-[22px]" aria-hidden />
            {s.chat}
            <span className="sr-only"> — {t.newChat}</span>
          </button>
        </div>

        {data && !data.signedIn && (
          <p className="shrink-0 border-t border-border px-5 py-4 text-xs leading-5 text-muted-foreground">
            {s.deviceOnly}{" "}
            <Link href={`/${locale}/login`} className="font-medium text-foreground underline underline-offset-4">
              {s.signIn}
            </Link>
          </p>
        )}
      </aside>
      <button type="button" aria-label={t.close} onClick={onClose} className="flex-1 bg-black/30" />
    </div>
  )
}

function ChatRowItem({ chat, active, onOpen, onDelete }: { chat: ChatRow; active: boolean; onOpen: () => void; onDelete: () => void }) {
  const { t } = useChatText()
  const s = t.chats
  const [confirming, setConfirming] = useState(false)

  if (confirming) {
    return (
      <li className="flex items-center gap-1.5 rounded-xl bg-muted px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-sm">{s.deleteConfirm}</span>
        <button type="button" onClick={onDelete} className="rounded-full bg-destructive px-3 py-1 text-xs font-medium text-white">
          {s.delete}
        </button>
        <button
          type="button"
          autoFocus
          onClick={() => setConfirming(false)}
          className="rounded-full px-3 py-1 text-xs font-medium hover:bg-background"
        >
          {s.cancel}
        </button>
      </li>
    )
  }

  return (
    <li className={cn("group flex items-center rounded-xl transition-colors", active ? "bg-muted" : "hover:bg-muted/60")}>
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? "page" : undefined}
        className="flex min-w-0 flex-1 items-center gap-2 py-3 ps-3 text-start text-[17px] text-foreground"
      >
        <span dir="auto" className="truncate">
          {chat.title ?? t.newChat}
        </span>
      </button>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        aria-label={s.options}
        title={s.options}
        className="me-1 flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-opacity hover:bg-background hover:text-foreground md:opacity-0 md:focus-visible:opacity-100 md:group-hover:opacity-100"
      >
        <MoreHorizontal className="size-4" aria-hidden />
      </button>
    </li>
  )
}
