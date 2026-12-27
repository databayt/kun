export interface ChatStep {
  name: string
  ok: boolean
  ms: number
}

export interface ChatTurn {
  id: string
  role: "user" | "assistant"
  text: string
  steps?: ChatStep[]
  feedback?: "good" | "bad" | null
}

export interface ChatRow {
  id: string
  title: string | null
  lang: string
  updatedAt: string
}

export interface ChatListView {
  chats: ChatRow[]
  next: string | null
  signedIn: boolean
}

/** What POST /api/chatbot streams, one JSON object per line. Shared with src/lib/chatbot/run.ts. */
export type TurnEvent =
  | { type: "thread"; id: string; title: string | null }
  | { type: "step"; name: string; state: "running" | "done" | "failed" }
  | { type: "reply"; id: string; text: string; steps: ChatStep[] }
  | { type: "unavailable" }
  | { type: "error"; code: "bad_request" | "rate_limited" | "not_found" | "secret" }
