# Chatbot: the Kun assistant

Ported from seek's `src/components/chatbot` (popup, full screen, saved chats). The server is Kun's own.

- **UI (this folder)**: `chatbot.tsx` is the launcher and panel, mounted in `src/app/[lang]/(root)/layout.tsx`. `ask-kun.tsx` is the header pill. Open it from anywhere with `window.dispatchEvent(new CustomEvent("open-chatbot", { detail: { full: true } }))`.
- **Server** (`src/lib/chatbot`): `run.ts` one turn, `loop.ts` the bounded tool loop, `tools.ts` docs search and read (scope `public` only, for everyone), `claude.ts` the key, switch and cap, `owner.ts` who a chat belongs to.
- **Routes**: `POST /api/chatbot` (NDJSON), `GET /api/chatbot/chats`, `GET|DELETE /api/chatbot/chats/[id]`, `POST /api/chatbot/feedback`.
- **Tables**: `ChatThread`, `ChatMessage`; spend is in `FrontSpend` under `chat-month:` and `chat-day:`.

| Env | Meaning |
| --- | --- |
| `KUN_CHAT_ENABLED` | `1` turns the lane on |
| `KUN_CHAT_ANTHROPIC_API_KEY` | The only key it uses. Missing = the "unavailable" notice |
| `KUN_CHAT_CAP_USD` | Monthly cap, default 5, never above 10 |

A visitor gets 20 answers a day (by address), a contributor 200. Docs links go to `/en/docs`, the only place docs are served.
