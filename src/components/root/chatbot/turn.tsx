"use client"

import { Fragment, memo, useState } from "react"
import Link from "next/link"
import { Check, Copy, Share, ThumbsDown, ThumbsUp } from "lucide-react"

import { cn } from "@/lib/utils"

import { useChatText } from "./use-chat-text"

/** The person's turn: a rounded bubble at the end side, up to 85% of the column. */
export const UserTurn = memo(function UserTurn({ text }: { text: string }) {
  return (
    <li className="flex justify-end">
      <p dir="auto" className="max-w-[85%] whitespace-pre-wrap break-words rounded-xl bg-muted px-3 py-2 text-[15px] leading-[1.4] text-foreground group-data-[expanded=true]/list:rounded-2xl group-data-[expanded=true]/list:bg-foreground/5 group-data-[expanded=true]/list:px-4 group-data-[expanded=true]/list:py-3 group-data-[expanded=true]/list:text-[17px] group-data-[expanded=true]/list:leading-[1.45] md:group-data-[expanded=true]/list:text-base">
        {text}
      </p>
    </li>
  )
})

/** The assistant's turn: no bubble and no avatar — its steps, then plain full-width text and content. */
export function AgentTurn({ steps, children }: { steps?: React.ReactNode; children?: React.ReactNode }) {
  return <li className="min-w-0 space-y-2.5 text-[15px] leading-6 group-data-[expanded=true]/list:text-[17px] group-data-[expanded=true]/list:leading-7 md:group-data-[expanded=true]/list:text-base">{steps}{children}</li>
}

/** An older assistant turn: text only, memoised so streaming does not re-render the history. */
export const PastAgentTurn = memo(function PastAgentTurn({ text }: { text: string }) {
  return (
    <AgentTurn>
      <Prose text={text} />
    </AgentTurn>
  )
})

/** An internal path the model may link to — never an external or protocol-relative URL. */
const SAFE_PATH = /^\/(?!\/)[\w\-./?=&%#]*$/

/** `**bold**`, `` `code` `` and `[label](/internal/path)` inside a line; everything else stays text (no HTML is ever parsed). */
function inline(line: string) {
  return line.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g).map((part, i) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={i} dir="ltr" className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">
          {part.slice(1, -1)}
        </code>
      )
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={i} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      )
    }
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part)
    if (link && SAFE_PATH.test(link[2]!)) {
      return (
        <Link key={i} href={link[2]!} className="font-medium text-clay underline underline-offset-4">
          {link[1]}
        </Link>
      )
    }
    return <Fragment key={i}>{part}</Fragment>
  })
}

type Block =
  | { kind: "p"; lines: string[] }
  | { kind: "h"; lines: string[] }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[] }

/** An answer as ChatGPT sets it: paragraphs, bold heads, `-` bullets and `1.` steps. */
export function Prose({ text, className }: { text: string; className?: string }) {
  const blocks: Block[] = []
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd()
    const bullet = /^\s*[-•*]\s+(.*)$/.exec(line)
    const step = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    const head = /^#{1,4}\s+(.*)$/.exec(line)
    const last = blocks.at(-1)
    if (!line.trim()) blocks.push({ kind: "p", lines: [] })
    else if (bullet || step) {
      const kind = bullet ? "ul" : "ol"
      const item = (bullet ?? step)![1]!
      if (last && (last.kind === "ul" || last.kind === "ol") && last.kind === kind) last.items.push(item)
      else blocks.push({ kind, items: [item] })
    } else if (head) blocks.push({ kind: "h", lines: [head[1]!] })
    else if (last?.kind === "p") last.lines.push(line)
    else blocks.push({ kind: "p", lines: [line] })
  }

  return (
    <div dir="auto" className={cn("space-y-3 text-start leading-[inherit] text-foreground", className)}>
      {blocks.map((b, i) =>
        b.kind === "ul" ? (
          <ul key={i} className="list-disc space-y-1.5 ps-6 marker:text-foreground">
            {b.items.map((item, j) => (
              <li key={j}>{inline(item)}</li>
            ))}
          </ul>
        ) : b.kind === "ol" ? (
          <ol key={i} className="list-decimal space-y-2 ps-6 marker:text-foreground">
            {b.items.map((item, j) => (
              <li key={j} className="ps-1">
                {inline(item)}
              </li>
            ))}
          </ol>
        ) : b.kind === "h" ? (
          <h3 key={i} className="pt-2 text-[1.1em] font-semibold leading-snug">
            {inline(b.lines[0]!)}
          </h3>
        ) : b.lines.length ? (
          <p key={i} className="whitespace-pre-wrap break-words">
            {inline(b.lines.join("\n"))}
          </p>
        ) : null
      )}
    </div>
  )
}

/**
 * The row under the latest answer: copy, thumbs up/down and share. A thumb is
 * saved on the message so answer quality can be counted; a failed save leaves
 * the person's mark in place.
 */
export function TurnActions({
  text,
  messageId,
  initial = null,
}: {
  text: string
  messageId: string
  initial?: "good" | "bad" | null
}) {
  const { t } = useChatText()
  const [copied, setCopied] = useState(false)
  const [vote, setVote] = useState<"good" | "bad" | null>(initial)
  const plain = text.replace(/\*\*|`/g, "").replace(/^#{1,4}\s+/gm, "")

  const mark = (next: "good" | "bad" | null) => {
    setVote(next)
    void fetch("/api/chatbot/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId, kind: next }),
    }).catch(() => {})
  }
  const copy = () => {
    void navigator.clipboard?.writeText(plain).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  // The answer goes to the phone's share sheet; without one it is copied.
  const share = () => {
    if (navigator.share) void navigator.share({ text: plain }).catch(() => {})
    else copy()
  }

  const button =
    "flex size-9 items-center justify-center rounded-lg text-foreground/70 transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40 [&_svg]:size-[19px]"

  return (
    <div className="-ms-2 flex items-center">
      <button type="button" className={button} aria-label={copied ? t.copied : t.copy} title={copied ? t.copied : t.copy} onClick={copy}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      </button>
      {vote !== "bad" && (
        <button type="button" className={button} aria-pressed={vote === "good"} aria-label={t.good} title={t.good} onClick={() => mark(vote === "good" ? null : "good")}>
          <ThumbsUp className={cn(vote === "good" && "fill-current")} aria-hidden />
        </button>
      )}
      {vote !== "good" && (
        <button type="button" className={button} aria-pressed={vote === "bad"} aria-label={t.bad} title={t.bad} onClick={() => mark(vote === "bad" ? null : "bad")}>
          <ThumbsDown className={cn(vote === "bad" && "fill-current")} aria-hidden />
        </button>
      )}
      <button type="button" className={button} aria-label={t.share} title={t.share} onClick={share}>
        <Share aria-hidden />
      </button>
    </div>
  )
}
