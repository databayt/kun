# The one memory — map of its pieces

One memory for driving and operating databayt. The Kun app (`~/machine`, `src/components/memory/`)
keeps one rebuildable SQLite FTS5 index (`~/.kun/memory/index.sqlite`) over every piece below and
serves it to every agent through the `memory` MCP. Markdown stays canonical. Skill: `memory`.

| Piece | Where | Written by | Read as |
| --- | --- | --- | --- |
| Team facts (the default write target) | `~/.kun/machine/notes/memory/` | the Kun app (default), the `memory` MCP via `/memories/team/<name>.md` | read/write, synced to every teammate by the notes sync |
| This Mac's facts (fallback only) | `~/.kun/memory/me/` | the Kun app when no notes folder exists | read/write, local |
| Company brain | `~/kun/.claude/memory/` (`facts/`, decisions, journal) | kun sessions, `propose_fact` | read only |
| Claude Code memories | `~/.claude/projects/*/memory/` | Claude Code auto-memory | read only |
| Codex | `~/.codex/AGENTS.md` | Codex | read only, one fact per `##` section |
| Gemini / Antigravity | `~/.gemini/GEMINI.md` | agy | read only, one fact per `##` section |
| Chat models (ChatGPT, claude.ai) | `~/.kun/memory/import/` | a person drops an export here (no API) | read only, one fact per `##` section |

Rules: recall and write through the `memory` MCP or the Kun app; a new source is a new row here plus a
read-only source in `sources.rs`, never a second store; nothing secret, ever.
