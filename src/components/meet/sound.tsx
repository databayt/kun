"use client"

// A browser may hold back sound until the guest presses something, and one who joined with the microphone off has not. While
// it does, one button lets the others be heard.
import { useEffect, useState } from "react"
import { Volume2Icon } from "lucide-react"
import type { Room } from "livekit-client"

import { Button } from "@/components/ui/button"

export function SoundButton({ room, lang }: { room: Room; lang: "en" | "ar" }): React.JSX.Element | null {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    const read = (): void => setHeld(!room.canPlaybackAudio)
    read()
    // The event's name as text: the library's enum is only loaded in the browser.
    const on = room.on.bind(room) as unknown as (e: string, f: () => void) => void
    const off = room.off.bind(room) as unknown as (e: string, f: () => void) => void
    on("audioPlaybackChanged", read)
    return () => off("audioPlaybackChanged", read)
  }, [room])
  if (!held) return null
  return (
    <div className="fixed inset-x-0 bottom-24 z-20 flex justify-center">
      <Button type="button" className="rounded-full shadow-lg" onClick={() => void room.startAudio().catch(() => undefined)}>
        <Volume2Icon aria-hidden />
        {lang === "ar" ? "شغّل الصوت" : "Turn on the sound"}
      </Button>
    </div>
  )
}
