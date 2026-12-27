"use client"

import { useEffect, useRef, useState } from "react"
import Image from "next/image"

import { cn } from "@/lib/utils"

/**
 * The round robot launcher at the end corner.
 *
 * Where the page has a dock (the site header's "Ask Kun" pill marks its
 * icon `data-chat-dock-icon`), the robot lives in the pill until the person
 * scrolls. Then it hops out: a squash, a somersault along an arc, white turning
 * to ink mid-air, a squishy landing in the corner and a cheeky wiggle. Back at
 * the top it jumps home into the pill. Pages without a dock (the dashboards)
 * show the launcher as before.
 */

type Phase = "docked" | "flying" | "floating"

/** Scrolled this far (px), the robot leaves the pill. */
const LEAVE_AT = 16
const FLIGHT_MS = 950
const HOME_MS = 700

export function Launcher({
  hidden,
  label,
  dir,
  locale,
  onOpen,
}: {
  hidden: boolean
  label: string
  dir: "ltr" | "rtl"
  locale: string
  onOpen: () => void
}) {
  const [phase, setPhase] = useState<Phase>("floating")
  const body = useRef<HTMLSpanElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const phaseRef = useRef<Phase>("floating")
  const flight = useRef<Animation[]>([])

  useEffect(() => {
    // The header renders the pill twice (desktop bar, phone bar); the dock is the one on screen.
    const dockIcon = () =>
      [...document.querySelectorAll<HTMLElement>("[data-chat-dock-icon]")].find((el) => el.getClientRects().length > 0) ?? null
    const still = window.matchMedia("(prefers-reduced-motion: reduce)")

    const set = (p: Phase) => {
      phaseRef.current = p
      setPhase(p)
    }
    const showDock = (on: boolean) => {
      document.querySelectorAll<HTMLElement>("[data-chat-dock-icon]").forEach((el) => {
        el.style.opacity = on ? "" : "0"
      })
    }
    const stop = () => {
      flight.current.forEach((a) => a.cancel())
      flight.current = []
    }

    // The arc from the pill icon to the corner, in the launcher's own frame.
    const keyframes = (from: DOMRect, to: DOMRect, fromFilter: string, toFilter: string) => {
      const dx = from.left + from.width / 2 - (to.left + to.width / 2)
      const dy = from.top + from.height / 2 - (to.top + to.height / 2)
      const s = from.width / to.width
      // Control point: up and a little sideways, so it hops before it falls.
      const cx = dx * 0.35
      const cy = Math.min(dy, 0) - 140
      const spin = dir === "rtl" ? -360 : 360
      const at = (t: number) => {
        const u = 1 - t
        return [u * u * dx + 2 * u * t * cx, u * u * dy + 2 * u * t * cy]
      }
      const frame = (t: number, sx: number, sy: number, rot: number, offset: number) => {
        const [x, y] = at(t)
        return { transform: `translate(${x}px, ${y}px) rotate(${rot}deg) scale(${sx}, ${sy})`, offset }
      }
      const move: Keyframe[] = [
        frame(0, s, s, 0, 0),
        frame(0, s * 1.35, s * 0.6, 0, 0.1), // crouch in the pill
        frame(0.08, s * 0.8, s * 1.4, -12, 0.2), // spring out
        frame(0.3, 0.7, 0.7, spin * 0.3, 0.38),
        frame(0.55, 0.9, 0.9, spin * 0.65, 0.55),
        frame(0.8, 1.05, 1.05, spin * 0.92, 0.72),
        frame(1, 1.3, 0.7, spin, 0.82), // splat
        frame(1, 0.88, 1.15, spin, 0.9),
        frame(1, 1, 1, spin - 10, 0.95), // a wink of a wiggle
        frame(1, 1, 1, spin, 1),
      ]
      const tint: Keyframe[] = [
        { filter: fromFilter, offset: 0 },
        { filter: fromFilter, offset: 0.35 },
        { filter: toFilter, offset: 0.6 },
        { filter: toFilter, offset: 1 },
      ]
      return { move, tint }
    }

    const leave = () => {
      const icon = dockIcon()
      const b = body.current
      const i = img.current
      stop()
      showDock(false)
      // The launcher is laid out (visibility hidden), so its rect is real — unless the panel hides it.
      const from = icon?.getBoundingClientRect()
      const to = b?.getBoundingClientRect()
      if (!icon || !b || !i || !from || !to || !to.width || still.matches) return set("floating")
      set("flying")
      const fromFilter = getComputedStyle(icon).filter || "none"
      const toFilter = getComputedStyle(i).filter || "none"
      const { move, tint } = keyframes(from, to, fromFilter, toFilter)
      const a = b.animate(move, { duration: FLIGHT_MS, easing: "cubic-bezier(.3,.1,.4,1)" })
      const c = i.animate(tint, { duration: FLIGHT_MS })
      flight.current = [a, c]
      a.onfinish = () => {
        stop()
        // After landing, a cheeky look around.
        flight.current = [
          b.animate(
            [
              { transform: "rotate(0deg)" },
              { transform: "rotate(-14deg)" },
              { transform: "rotate(10deg)" },
              { transform: "rotate(-6deg)" },
              { transform: "rotate(0deg)" },
            ],
            { duration: 600, delay: 120, easing: "ease-in-out" }
          ),
        ]
        set("floating")
      }
    }

    const home = () => {
      const icon = dockIcon()
      const b = body.current
      const i = img.current
      stop()
      if (!icon || !b || !i || still.matches || !b.getBoundingClientRect().width) {
        showDock(true)
        return set("docked")
      }
      set("flying")
      const from = b.getBoundingClientRect()
      const to = icon.getBoundingClientRect()
      const fromFilter = getComputedStyle(i).filter || "none"
      const toFilter = getComputedStyle(icon).filter || "none"
      // The same arc, run backwards: up from the corner and down into the pill.
      const { move, tint } = keyframes(to, from, toFilter, fromFilter)
      // Crouch in the corner, spring up, somersault back and shrink into the pill.
      const back = [move[6], move[5], move[4], move[3], move[2], move[0]].map((k, n, all) => ({
        ...k,
        offset: n / (all.length - 1),
      }))
      const a = b.animate(back, { duration: HOME_MS, easing: "cubic-bezier(.5,0,.7,.4)" })
      const c = i.animate(
        [...tint].reverse().map((k, n, all) => ({ ...k, offset: n / (all.length - 1) })),
        { duration: HOME_MS }
      )
      flight.current = [a, c]
      a.onfinish = () => {
        stop()
        set("docked")
        showDock(true)
        // The pill catches it with a little pop.
        icon.animate(
          [
            { transform: "scale(0.4)" },
            { transform: "scale(1.35) rotate(-10deg)" },
            { transform: "scale(0.9) rotate(6deg)" },
            { transform: "scale(1) rotate(0deg)" },
          ],
          { duration: 420, easing: "ease-out" }
        )
      }
    }

    const decide = () => {
      if (!dockIcon()) {
        if (phaseRef.current !== "floating") set("floating")
        return
      }
      const away = window.scrollY > LEAVE_AT
      const p = phaseRef.current
      if (away && p === "docked") leave()
      else if (!away && p === "floating") home()
    }

    // First paint: no show; just sit where the scroll says.
    if (dockIcon()) {
      if (window.scrollY > LEAVE_AT) {
        showDock(false)
        set("floating")
      } else {
        showDock(true)
        set("docked")
      }
    }

    let frame = 0
    const onScroll = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(decide)
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      window.removeEventListener("scroll", onScroll)
      cancelAnimationFrame(frame)
      stop()
      showDock(true)
    }
  }, [dir])

  const docked = phase === "docked"

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      aria-hidden={docked || undefined}
      tabIndex={docked ? -1 : undefined}
      data-chat-button
      data-phase={phase}
      dir={dir}
      data-locale={locale}
      className={cn(
        "group fixed bottom-4 end-4 z-40 flex size-14 items-center justify-center rounded-full bg-transparent p-2 shadow-none md:size-16",
        "dark:bg-transparent dark:hover:bg-transparent",
        docked && "pointer-events-none invisible",
        hidden && "hidden"
      )}
    >
      <span
        ref={body}
        className="block size-full transition-transform duration-200 group-hover:scale-110 group-hover:-rotate-6 motion-reduce:transition-none"
      >
        <Image
          ref={img}
          src="/robot.png"
          alt=""
          width={64}
          height={64}
          aria-hidden
          className="size-full object-contain dark:invert"
        />
      </span>
    </button>
  )
}
