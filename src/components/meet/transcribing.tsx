"use client"

// Tells a guest that someone in the room is transcribing. The Kun app says so in a data message on the topic
// `kun.transcribing` ({on, by}), again every 20 seconds and to everyone who joins (databayt/machine#254). The notice
// clears when they stop or leave.
import { useEffect, useState } from "react"
import { CaptionsIcon } from "lucide-react"
import type { Room } from "livekit-client"

const TOPIC = "kun.transcribing"

/** `true` or `false` when the payload is an announcement, null for anything else. */
export function parseAnnounce(payload: Uint8Array): boolean | null {
  try {
    const v = JSON.parse(new TextDecoder().decode(payload)) as { on?: unknown } | null
    return typeof v?.on === "boolean" ? v.on : null
  } catch {
    return null
  }
}

/** Who is transcribing now, by participant identity. */
function useTranscribers(room: Room | null): ReadonlySet<string> {
  const [who, setWho] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (!room) return
    const change = (id: string, on: boolean): void =>
      setWho((old) => {
        if (old.has(id) === on) return old
        const next = new Set(old)
        if (on) next.add(id)
        else next.delete(id)
        return next
      })
    const data = (payload: Uint8Array, p?: { identity: string }, _kind?: unknown, topic?: string): void => {
      const on = topic === TOPIC && p ? parseAnnounce(payload) : null
      if (on !== null && p) change(p.identity, on)
    }
    const gone = (p: { identity: string }): void => change(p.identity, false)
    room.on("dataReceived", data).on("participantDisconnected", gone)
    return () => {
      room.off("dataReceived", data).off("participantDisconnected", gone)
      setWho(new Set())
    }
  }, [room])
  return who
}

export function TranscribingNotice({ room, lang }: { room: Room | null; lang: "en" | "ar" }): React.JSX.Element | null {
  if (!useTranscribers(room).size) return null
  return (
    <p role="status" className="bg-background/90 fixed top-5 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2 text-sm shadow-lg backdrop-blur">
      <CaptionsIcon className="size-4 shrink-0" strokeWidth={1.75} />
      {lang === "ar" ? "يجري تفريغ هذا الاجتماع نصياً" : "This meeting is being transcribed"}
    </p>
  )
}
