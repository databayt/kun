"use client"

import { useCallback, useRef, useState } from "react"

import type { ChatLang } from "./dictionary"
import type { ChatStep, ChatTurn, TurnEvent } from "./types"

const POINTER_KEY = "kun-chat:last"
const POINTER_TTL_MS = 3 * 24 * 3_600_000

export type ChatProblem = "unavailable" | "rate_limited" | "secret" | "error" | null

interface LiveStep {
  name: string
  state: "running" | "done" | "failed"
}

const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random()))

function readPointer(): string | null {
  try {
    const raw = window.localStorage.getItem(POINTER_KEY)
    if (!raw) return null
    const { id, at } = JSON.parse(raw) as { id: string; at: number }
    return Date.now() - at < POINTER_TTL_MS ? id : null
  } catch {
    return null
  }
}

function writePointer(id: string | null) {
  try {
    if (id) window.localStorage.setItem(POINTER_KEY, JSON.stringify({ id, at: Date.now() }))
    else window.localStorage.removeItem(POINTER_KEY)
  } catch {
    /* private mode — the chat still works, it just isn't reopened */
  }
}

/**
 * The conversation: messages, the turn running now, and the tool steps as they
 * arrive. A sent message shows at once; the reply streams in as NDJSON
 * (`TurnEvent`). `unavailable` is the cap / missing key / Claude error state —
 * the panel then shows the "read the docs" fallback instead of text.
 */
export function useChat(lang: ChatLang) {
  const [threadId, setThreadId] = useState<string | null>(null)
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [busy, setBusy] = useState(false)
  const [live, setLive] = useState<LiveStep[]>([])
  const [problem, setProblem] = useState<ChatProblem>(null)
  const [lost, setLost] = useState<{ text: string; at: number } | null>(null)
  const threadRef = useRef<string | null>(null)
  const busyRef = useRef(false)

  const setThread = useCallback((id: string | null) => {
    threadRef.current = id
    setThreadId(id)
    writePointer(id)
  }, [])

  const reset = useCallback(() => {
    setThread(null)
    setTurns([])
    setLive([])
    setProblem(null)
  }, [setThread])

  const open = useCallback(
    async (id: string) => {
      setProblem(null)
      setLive([])
      const res = await fetch(`/api/chatbot/chats/${id}`, { cache: "no-store" }).catch(() => null)
      if (!res?.ok) {
        reset()
        return false
      }
      const data = (await res.json()) as {
        id: string
        messages: { id: string; role: "USER" | "ASSISTANT"; content: string; steps: ChatStep[] | null; feedback: string | null }[]
      }
      setThread(data.id)
      setTurns(
        data.messages.map((m) => ({
          id: m.id,
          role: m.role === "USER" ? "user" : "assistant",
          text: m.content,
          steps: m.steps ?? undefined,
          feedback: m.feedback === "good" || m.feedback === "bad" ? m.feedback : null,
        })),
      )
      return true
    },
    [reset, setThread],
  )

  /** Reopen this browser's last chat, if there is a recent one. */
  const restore = useCallback(async () => {
    const id = readPointer()
    if (id && !threadRef.current) await open(id)
  }, [open])

  const send = useCallback(
    async (raw: string): Promise<boolean> => {
      const text = raw.trim()
      if (!text || busyRef.current) return false
      busyRef.current = true
      setBusy(true)
      setProblem(null)
      setLive([])
      setTurns((prev) => [...prev, { id: uid(), role: "user", text }])
      let accepted = true
      try {
        const res = await fetch("/api/chatbot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ threadId: threadRef.current, message: text, lang }),
        })
        if (!res.ok || !res.body) throw new Error(`http ${res.status}`)
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""
        const handle = (e: TurnEvent) => {
          if (e.type === "thread") setThread(e.id)
          else if (e.type === "step") {
            setLive((prev) => {
              const rest = prev.filter((s) => !(s.name === e.name && s.state === "running"))
              return [...rest, { name: e.name, state: e.state }]
            })
          } else if (e.type === "reply") {
            setTurns((prev) => [...prev, { id: e.id, role: "assistant", text: e.text, steps: e.steps }])
          } else if (e.type === "unavailable") {
            accepted = false
            setProblem("unavailable")
          }
          else if (e.type === "error") {
            accepted = false
            setProblem(e.code === "rate_limited" || e.code === "secret" ? e.code : "error")
          }
        }
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let nl: number
          while ((nl = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, nl).trim()
            buffer = buffer.slice(nl + 1)
            if (line) handle(JSON.parse(line) as TurnEvent)
          }
        }
      } catch {
        accepted = false
        setProblem("error")
      } finally {
        busyRef.current = false
        setBusy(false)
        setLive([])
      }
      if (!accepted) {
        // The words come back into the composer instead of vanishing.
        setTurns((prev) => prev.slice(0, -1))
        setLost({ text, at: Date.now() })
      }
      return true
    },
    [lang, setThread],
  )

  return { threadId, turns, busy, live, problem, lost, send, open, reset, restore }
}
