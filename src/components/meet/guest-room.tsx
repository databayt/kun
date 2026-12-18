"use client"

// Guest side of a Machine meeting: a name, a Join button, then tiles and icon controls. Reached from an
// invite link (`/<lang>/meet/<room>?k=<key>`), no account. The media library loads only in the browser,
// from the Join handler (`import("livekit-client")`) — never in the server bundle.
import { useEffect, useRef, useState } from "react"
import { MicIcon, MicOffIcon, MonitorUpIcon, PhoneOffIcon, VideoIcon, VideoOffIcon } from "lucide-react"
import type { Participant, Room } from "livekit-client"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import { TranscribingNotice } from "./transcribing"

type Lang = "en" | "ar"
type Phase = "form" | "joining" | "live" | "left" | "error"

const ROOM_RE = /^machine-[0-9a-f]{24}$/
const KEY_RE = /^[A-Za-z0-9_-]{22}$/

const copy = {
  title: { en: "Join the meeting", ar: "انضم إلى الاجتماع" },
  name: { en: "Your name", ar: "اسمك" },
  join: { en: "Join", ar: "انضمام" },
  joining: { en: "Joining…", ar: "جارٍ الانضمام…" },
  invalid: { en: "This link is not valid.", ar: "هذا الرابط غير صالح." },
  unsupported: { en: "This browser can't join the meeting. Try a recent Chrome, Edge, Safari or Firefox.", ar: "لا يمكن لهذا المتصفح الانضمام إلى الاجتماع. جرّب نسخة حديثة من Chrome أو Edge أو Safari أو Firefox." },
  failed: { en: "Could not join the meeting. Try again.", ar: "تعذّر الانضمام إلى الاجتماع. حاول مرة أخرى." },
  busy: { en: "Too many attempts. Wait a minute and try again.", ar: "محاولات كثيرة. انتظر دقيقة ثم حاول مجددًا." },
  left: { en: "You left the meeting", ar: "غادرت الاجتماع" },
  rejoin: { en: "Rejoin", ar: "إعادة الانضمام" },
  you: { en: "You", ar: "أنت" },
  mic: { en: "Microphone", ar: "الميكروفون" },
  camera: { en: "Camera", ar: "الكاميرا" },
  share: { en: "Share screen", ar: "مشاركة الشاشة" },
  leave: { en: "Leave", ar: "مغادرة" },
} as const

interface TileSpec {
  key: string
  participant: Participant
  screen: boolean
}

const COLS = {
  1: "grid-cols-1",
  2: "grid-cols-1 sm:grid-cols-2",
  3: "grid-cols-2 lg:grid-cols-3",
  4: "grid-cols-2 lg:grid-cols-4",
} as const

const gridCols = (n: number): 1 | 2 | 3 | 4 => (n <= 1 ? 1 : n === 2 ? 2 : n <= 6 ? 3 : 4)
const initialOf = (name: string): string => Array.from(name.trim())[0]?.toUpperCase() ?? "?"
/** The source of a track, compared as text (the library's enum is only loaded in the browser). */
const sourceOf = (p: { source: unknown }): string => String(p.source)

export function GuestRoom({ lang, room, k }: { lang: Lang; room: string; k: string }): React.JSX.Element {
  const t = (c: { en: string; ar: string }): string => c[lang]
  const valid = ROOM_RE.test(room) && KEY_RE.test(k)
  const [phase, setPhase] = useState<Phase>("form")
  const [name, setName] = useState("")
  const [error, setError] = useState("")
  const [unsupported, setUnsupported] = useState(false)
  const [live, setLive] = useState<Room | null>(null)
  const [, setTick] = useState(0)
  const roomRef = useRef<Room | null>(null)
  const leaving = useRef(false)

  useEffect(() => {
    if (typeof RTCPeerConnection === "undefined" || typeof navigator === "undefined" || !navigator.mediaDevices) setUnsupported(true)
    return () => {
      leaving.current = true
      void roomRef.current?.disconnect()
    }
  }, [])

  async function join(): Promise<void> {
    const who = name.trim()
    if (!who || phase === "joining") return
    leaving.current = false
    setError("")
    setPhase("joining")
    try {
      const res = await fetch("/api/meet/guest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ room, k, name: who.slice(0, 60) }),
      })
      if (!res.ok) {
        setError(res.status === 403 ? t(copy.invalid) : res.status === 429 ? t(copy.busy) : t(copy.failed))
        setPhase("error")
        return
      }
      const ticket = (await res.json()) as { url: string; token: string }
      const lk = await import("livekit-client")
      const r = new lk.Room({ adaptiveStream: true, dynacast: true })
      roomRef.current = r
      const bump = (): void => setTick((n) => n + 1)
      const listen = r.on.bind(r) as unknown as (event: string, f: () => void) => void
      for (const e of [
        lk.RoomEvent.ParticipantConnected,
        lk.RoomEvent.ParticipantDisconnected,
        lk.RoomEvent.TrackSubscribed,
        lk.RoomEvent.TrackUnsubscribed,
        lk.RoomEvent.TrackMuted,
        lk.RoomEvent.TrackUnmuted,
        lk.RoomEvent.LocalTrackPublished,
        lk.RoomEvent.LocalTrackUnpublished,
        lk.RoomEvent.ParticipantNameChanged,
      ] as const)
        listen(e, bump)
      r.on(lk.RoomEvent.Disconnected, () => {
        roomRef.current = null
        setLive(null)
        if (!leaving.current) setPhase("left")
      })
      await r.connect(ticket.url, ticket.token)
      setLive(r)
      setPhase("live")
      // A computer without a camera (or a refused permission) still joins with its microphone.
      await r.localParticipant.setMicrophoneEnabled(true).catch(() => undefined)
      await r.localParticipant.setCameraEnabled(true).catch(() => undefined)
      bump()
    } catch {
      void roomRef.current?.disconnect()
      roomRef.current = null
      setError(t(copy.failed))
      setPhase("error")
    }
  }

  if (!valid) return <Screen><p role="alert" className="text-sm">{t(copy.invalid)}</p></Screen>
  if (unsupported) return <Screen><p role="alert" className="text-sm">{t(copy.unsupported)}</p></Screen>

  if (phase === "live" && live) {
    const local = live.localParticipant
    const specs: TileSpec[] = []
    for (const p of [local, ...live.remoteParticipants.values()]) {
      specs.push({ key: p.identity, participant: p, screen: false })
      if ([...p.trackPublications.values()].some((x) => sourceOf(x) === "screen_share" && x.track))
        specs.push({ key: `${p.identity}:screen`, participant: p, screen: true })
    }
    const toggle = (run: (on: boolean) => Promise<unknown>, on: boolean) => () =>
      void run(!on).catch(() => undefined).finally(() => setTick((n) => n + 1))
    const mic = local.isMicrophoneEnabled
    const cam = local.isCameraEnabled
    const sharing = local.isScreenShareEnabled
    return (
      <main className="min-h-dvh p-3 pb-24">
        <TranscribingNotice room={live} lang={lang} />
        <div className={cn("grid gap-2", COLS[gridCols(specs.length)])}>
          {specs.map((s) => (
            <Tile key={s.key} spec={s} you={t(copy.you)} isLocal={s.participant === local} />
          ))}
        </div>
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-20 flex justify-center">
          <div className="bg-background/90 pointer-events-auto flex items-center gap-2 rounded-full p-2 shadow-lg backdrop-blur">
            <Control label={t(copy.mic)} on={mic} onClick={toggle((v) => local.setMicrophoneEnabled(v), mic)}>
              {mic ? <MicIcon /> : <MicOffIcon />}
            </Control>
            <Control label={t(copy.camera)} on={cam} onClick={toggle((v) => local.setCameraEnabled(v), cam)}>
              {cam ? <VideoIcon /> : <VideoOffIcon />}
            </Control>
            <Control label={t(copy.share)} on={sharing} onClick={toggle((v) => local.setScreenShareEnabled(v), sharing)} accent>
              <MonitorUpIcon />
            </Control>
            <Button
              size="icon-lg"
              className="rounded-full bg-red-600 text-white hover:bg-red-600/90"
              aria-label={t(copy.leave)}
              title={t(copy.leave)}
              onClick={() => void live.disconnect()}
            >
              <PhoneOffIcon strokeWidth={1.75} />
            </Button>
          </div>
        </div>
      </main>
    )
  }

  if (phase === "left")
    return (
      <Screen>
        <p className="text-lg font-medium">{t(copy.left)}</p>
        <Button onClick={() => setPhase("form")}>{t(copy.rejoin)}</Button>
      </Screen>
    )

  return (
    <Screen>
      <h1 className="text-xl font-semibold">{t(copy.title)}</h1>
      <form
        className="flex w-full max-w-xs flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void join()
        }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          required
          autoFocus
          autoComplete="name"
          placeholder={t(copy.name)}
          aria-label={t(copy.name)}
          dir="auto"
          className="border-input bg-background h-10 rounded-md border px-3 text-sm outline-none focus-visible:ring-2"
        />
        <Button type="submit" disabled={!name.trim() || phase === "joining"}>
          {phase === "joining" ? t(copy.joining) : t(copy.join)}
        </Button>
        {phase === "error" && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </form>
    </Screen>
  )
}

function Screen({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 p-6 text-center">
      <span className="text-muted-foreground absolute top-4 text-sm font-semibold tracking-wide">Kun</span>
      {children}
    </main>
  )
}

function Control({ label, on, accent = false, onClick, children }: { label: string; on: boolean; accent?: boolean; onClick: () => void; children: React.ReactNode }): React.JSX.Element {
  return (
    <Button
      size="icon-lg"
      variant={accent ? (on ? "default" : "secondary") : on ? "secondary" : "default"}
      className="rounded-full [&_svg]:stroke-[1.75]"
      aria-label={label}
      aria-pressed={on}
      title={label}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}

/** One tile: the person's camera (or their screen), their name over it; a letter when there is no video. Remote audio plays from here. */
function Tile({ spec, you, isLocal }: { spec: TileSpec; you: string; isLocal: boolean }): React.JSX.Element {
  const { participant: p, screen } = spec
  const video = useRef<HTMLVideoElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const pubs = [...p.trackPublications.values()]
  const want = screen ? "screen_share" : "camera"
  const shown = pubs.find((x) => sourceOf(x) === want && x.track && !x.isMuted)
  const videoKey = shown?.trackSid ?? ""
  const audioKey = isLocal || screen ? "" : pubs.filter((x) => String(x.track?.kind) === "audio" && x.track).map((x) => x.trackSid).join()
  const name = (p.name || p.identity || "").trim()

  useEffect(() => {
    const el = video.current
    const track = shown?.track
    if (!el || !track) return
    track.attach(el)
    return () => {
      track.detach(el)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoKey])

  useEffect(() => {
    const div = host.current
    if (!div || !audioKey) return
    const attached = pubs.flatMap((x) => (String(x.track?.kind) === "audio" && x.track ? [x.track] : []))
    for (const track of attached) div.appendChild(track.attach())
    return () => {
      for (const track of attached) for (const el of track.detach()) el.remove()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioKey])

  return (
    <div className="bg-muted relative aspect-video overflow-hidden rounded-2xl">
      <video
        ref={video}
        autoPlay
        playsInline
        muted
        className={cn("absolute inset-0 size-full", screen ? "object-contain" : "object-cover", isLocal && !screen && "-scale-x-100", !shown && "hidden")}
      />
      {!shown && (
        <span aria-hidden className="text-muted-foreground absolute inset-0 flex items-center justify-center text-4xl font-medium">
          {initialOf(name)}
        </span>
      )}
      <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/50 to-transparent px-3 pt-6 pb-2 text-xs text-white" dir="auto">
        {isLocal ? you : name}
      </span>
      <div ref={host} hidden />
    </div>
  )
}
