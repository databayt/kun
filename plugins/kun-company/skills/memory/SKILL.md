---
name: memory
description: The one company memory — what databayt remembers, where each piece lives, how to recall and write
lane: build
effort: medium
when_to_use: "Use when the question is what the company remembers, or a fact should be remembered, forgotten or found — across Claude Code, Codex, Gemini, the Kun app and chat models. Not /learn (mining git history) or /decide (the decision journal). Triggers on: memory, remember this, what do we remember about, forget this, recall, الذاكرة, تذكّر, ماذا نتذكر عن."
argument-hint: "[recall <query>|remember <fact>|forget <slug>|map]"
---

# memory — one memory for driving and operating databayt

There is **one** memory. It has no scopes a person chooses between ("me", "team", "org"). The pieces
below are only where facts happen to be written; the Kun app indexes all of them into one store.

Read `.claude/memory/MAP.md` first: it names every piece, where it lives, who writes it and how it is read.

## Recall
1. The `memory` MCP (the Kun app's native store: `machine --mcp memory`) — searches every piece at once.
   Register it once: `claude mcp add memory -- /Applications/Kun.app/Contents/MacOS/machine --mcp memory` on a Mac; on Windows and Linux the
   setup registers it with the app's own path (`~/.claude/mcp.json` → `memory`).
2. Without the MCP: grep the pieces in MAP.md, newest first.
3. In the Kun app: ask the home chat, or open Settings → Memory (one list, each fact tagged by source).

## Write
- Company facts go to the **shared team folder** (Abdout, 12-12): every teammate's app gets them through
  the notes sync. Through the `memory` MCP, write the path `/memories/team/<name>.md` (`create`) — the
  MCP writes where the path says, so name `team`; `/memories/me/` is only for this computer. The Kun app
  writes to team by default.
- Never write a secret, a key, a personal phone number or a client's private data. The app refuses
  secret-looking text; you refuse the rest.
- One fact per file, frontmatter `name` / `description` / `metadata.type` (user · feedback · project · reference).
- Update the fact that already covers it; never a duplicate.

## Never
- Never start a second memory store. A new source is added as a read-only source of the Kun app's
  index (`machine/src/components/memory/sources.rs`), and a row in MAP.md.
