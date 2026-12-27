"use client"

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import { ArrowUp, Mic, Square } from "lucide-react"

import { cn } from "@/lib/utils"

import { PlusMenu, SettingsMenu } from "./composer-menus"
import { useChatText } from "./use-chat-text"

/** About six lines of text before the box scrolls. */
const MAX_HEIGHT_PX = 168
const SPEECH_LANG = { ar: "ar-SA", en: "en-US" } as const

type Recognition = {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onend: (() => void) | null
  onerror: ((e: { error: string }) => void) | null
  start: () => void
  stop: () => void
}
type RecognitionCtor = new () => Recognition

const noop = () => () => {}

function speechCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor
    webkitSpeechRecognition?: RecognitionCtor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

/**
 * A grey pill whose textarea grows to six lines. Inside its end sit the mic
 * (dictation into the box, where the browser has it) and one black round
 * button: send, or a stop square while a turn runs. Enter sends, Shift+Enter
 * breaks a line.
 */
export function Composer({
  onSend,
  disabled,
  busy = false,
  autoFocus,
  restore,
  variant = "popup",
  onNewChat,
  onExitFull,
}: {
  /** Resolves true when the message was accepted; the text is cleared then. */
  onSend: (text: string) => Promise<boolean>
  /** A sent message the server refused: back into an empty composer. */
  restore?: { text: string; at: number } | null
  disabled?: boolean
  /** A turn is running: the black button shows a stop square. */
  busy?: boolean
  autoFocus?: boolean
  /** popup: the Hogwarts pill. full: the Kun desktop pill. */
  variant?: "popup" | "full"
  /** Full only: the settings menu's actions. */
  onNewChat?: () => void
  onExitFull?: () => void
}) {
  const { t, locale } = useChatText()
  const [text, setText] = useState("")
  const ref = useRef<HTMLTextAreaElement>(null)
  // Known only in the browser: false on the server, so the mic appears after hydration.
  const speech = useSyncExternalStore(
    noop,
    () => !!speechCtor(),
    () => false
  )
  // Typing before hydration is lost: read-only until the page can take the message.
  const ready = useSyncExternalStore(
    noop,
    () => true,
    () => false
  )
  const [listening, setListening] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const recognition = useRef<Recognition | null>(null)

  useEffect(() => () => recognition.current?.stop(), [])

  // `field-sizing: content` is not in Safari yet.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT_PX)}px`
  }, [text])

  // What the server refused comes back — into an empty composer only, once per refusal.
  const [restoredAt, setRestoredAt] = useState<number | null>(null)
  if (restore?.text && restore.at !== restoredAt) {
    setRestoredAt(restore.at)
    if (!text) setText(restore.text)
  }

  // The + menu's prompt starters: put them at the front of the box and keep typing.
  const insert = (prefix: string) => {
    setText((prev) => (prev.trim() ? `${prefix}${prev}` : prefix))
    requestAnimationFrame(() => {
      const el = ref.current
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    })
  }

  const canSend = !disabled && !busy && !!text.trim()
  const submit = async () => {
    if (!canSend) return
    recognition.current?.stop()
    if (await onSend(text)) setText("")
  }

  const listen = () => {
    if (listening) return recognition.current?.stop()
    const Ctor = speechCtor()
    if (!Ctor) return
    const r = new Ctor()
    r.lang = SPEECH_LANG[locale]
    r.interimResults = true
    r.continuous = false
    const before = text ? `${text.trimEnd()} ` : ""
    r.onresult = (e) => {
      const said = Array.from(e.results, (res) => res[0]?.transcript ?? "").join("")
      setText(before + said)
    }
    r.onend = () => setListening(false)
    r.onerror = (e) => {
      setListening(false)
      if (e.error === "aborted") return
      setVoiceError(
        e.error === "not-allowed" || e.error === "service-not-allowed"
          ? t.voiceDenied
          : e.error === "no-speech"
            ? t.voiceNoSpeech
            : t.voiceFailed
      )
    }
    recognition.current = r
    setVoiceError(null)
    setListening(true)
    try {
      r.start()
    } catch {
      setListening(false)
    }
  }

  const full = variant === "full"
  const round = cn("flex shrink-0 items-center justify-center rounded-full transition-colors", full ? "size-10" : "size-8")
  const black = cn(round, "bg-foreground text-background")

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      className={cn("flex flex-wrap items-end", full && "w-full")}
    >
      <div
        className={cn(
          "flex min-w-0 flex-1 items-end gap-1 bg-background transition-shadow",
          full
            ? "min-h-[60px] rounded-[30px] border border-border/60 p-2 ps-2 shadow-[0_4px_16px_-10px_rgb(0_0_0/0.10)] focus-within:shadow-[0_4px_18px_-10px_rgb(0_0_0/0.14)]"
            : "min-h-10 rounded-3xl border border-border py-1 ps-4 pe-1 focus-within:border-ring"
        )}
      >
        {full && <PlusMenu onInsert={insert} />}
        <textarea
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void submit()
            }
          }}
          rows={1}
          readOnly={!ready}
          maxLength={1000}
          autoFocus={autoFocus}
          enterKeyHint="send"
          placeholder={t.placeholder}
          aria-label={t.placeholder}
          className={cn(
            "min-w-0 flex-1 resize-none self-center bg-transparent py-1.5 leading-6 outline-none placeholder:text-muted-foreground",
            full ? "text-[17px]" : "text-base sm:text-sm"
          )}
        />
        {speech && !busy && (
          <button
            type="button"
            onClick={listen}
            disabled={disabled}
            aria-label={listening ? t.stopVoice : t.voice}
            aria-pressed={listening}
            title={listening ? t.stopVoice : t.voice}
            className={cn(
              round,
              listening ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              "disabled:opacity-40"
            )}
          >
            {listening ? (
              <Square className="size-3.5 animate-pulse fill-current" aria-hidden />
            ) : (
              <Mic className={full ? "size-5" : "size-[18px]"} aria-hidden />
            )}
          </button>
        )}
        {busy ? (
          <span role="status" aria-label={t.working} className={black}>
            <Square className="size-3.5 fill-current" aria-hidden />
          </span>
        ) : full && !text.trim() && onNewChat && onExitFull ? (
          // Empty box: the gear sits where send will be; the first letter typed turns it into send.
          <SettingsMenu onNewChat={onNewChat} onExitFull={onExitFull} />
        ) : (
          <button type="submit" aria-label={t.send} disabled={!canSend} className={cn(black, "disabled:bg-foreground/20")}>
            <ArrowUp className={full ? "size-5" : "size-[18px]"} strokeWidth={2.5} aria-hidden />
          </button>
        )}
      </div>
      {voiceError && (
        <p role="alert" className="basis-full pt-1.5 text-center text-xs text-muted-foreground">
          {voiceError}
        </p>
      )}
    </form>
  )
}
