# scripts/support — school support desk tools

Generalised from the Al-Ibda runbook tools. One config per school in `schools/<school>.json`
(ids only: `schoolId`, `subdomain`, `loginPrefix`, `chats`, `replyChat`, `readOnlyChats`).
Runbook: `.claude/skills/school-support/SKILL.md`.

**This repo is public.** Nothing here contains a secret, a PIN, a phone number or message content.
Private state (voice transcripts, PINs, backups, reply drafts) lives under `~/.cache/support/<school>/`.

| Tool                                                                                   | What                                                                                                       |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `wa-read.sh <school> <chat> "<since>"`                                                 | Read a WhatsApp chat (local ChatStorage.sqlite, read-only), voice notes transcribed (ffmpeg + mlx_whisper) |
| `q.sh [-w] [-s school] -c "sql"`                                                       | psql on prod, read-only unless `-w`; school id as `:'school'`                                              |
| `issue-login.mjs <school> <teacherId> [apply]`                                         | First login for a teacher without one; refuses re-issues                                                   |
| `example-move-classes-1125.mjs <school> --from --to --sections [apply --expect N/M/K]` | Move a teacher's timetable rows; backup first, counts verified                                             |
| `kb.mjs <add\|list\|retire\|promoted>`                                                 | Wrapper over `~/hogwarts/scripts/support/kb.ts`                                                            |
| `ledger.mjs [school] [--since D] [--db]`                                               | Baseline: asks, first-reply latency, who solved them → `~/.claude/state/support-ledger.json`               |

| `loop.mjs <ingest\|sla\|promote\|digest\|ledger\|bench\|run\|pin\|send\|check\|status>` | The autonomous loop (Phase 7): cases, stages, scrubbed work orders, lanes. **Dry run** until `engine.json → jobs.$support.live`. Docs: `content/docs/support-loop.mdx` |
| `loop.mjs <pull\|close\|mark\|kbdraft\|scorecard>` | The Al-Ibda trial (one JSON line each): `pull` reads the `support` issues of databayt/hogwarts into `cases.json` (works on any machine, no WhatsApp); `close <case> <ali\|ali+agent\|abdout> [--note] [--replied-at ISO]`; `mark <case> <up\|down>`; `kbdraft <case> --file <json>` (scrubbed draft in `~/.cache/support/<school>/kb-drafts/`, never the DB); `scorecard [--weeks 2]` → `~/.claude/state/support/scorecard.json` with the autopilot gate (closedShare ≥ 0.70 of decided cases, quality ≥ 0.90, zero privacy incidents, median first reply < 15 min). Posting (issues, comments, labels) only when `$support.live` OR `$support.trial`, always through the scrub gate (blocked, not trimmed). `SUPPORT_GH_FIXTURE=<json>` replaces gh (reads from the file; would-be writes go to `<file>.posts.jsonl`); fixture: `fixtures/trial-issues.json`. Docs: `content/docs/support.mdx` |
| `loop.mjs inbox [--school s] [--dry-run]` | Pull the hogwarts support inbox (`GET/PATCH /api/support/inbox`, doors report / chatbot / whatsapp) into `cases.json` (new fields `door`, `senderRole`, `inboxId`), cursor in `cases-meta.json → inboxCursor`, scrub-gated, new items PATCHed `read`. Base `SUPPORT_INBOX_URL` (default `https://balqalam.com`), token `SUPPORT_INBOX_TOKEN` or Keychain `support-inbox-token`. `ingest` runs it first (`--no-inbox` skips). Tests: `node --test scripts/support/` |
| `loop.mjs read [--school s] [--case id] [--dry-run]` | Media to text on this Mac, $0: for cases with `media` and no `readAt`, re-fetch fresh presigned urls, download to `~/.cache/support/<school>/media/<case>/`, voice/video via ffmpeg + `mlx_whisper` (large-v3-turbo), screenshots + video keyframes described by the haiku lane → `~/.cache/support/<school>/readings/<case>.md` (private; sections Voice / Video / Images), case `readAt` (`readBlocked` if the scrub gate flags the text). `ingest` runs it after `inbox` (`--no-read` skips); missing tool = skipped, `readAt` stays null. |
| `bench.mjs [--n N] [--dry-run] [--paid]` | A lane earns a stage: scores hermes/free (haiku and claude only with `--paid`) on scrubbed ledger cases → `~/.claude/state/support/bench.json` |
| `launchd/` | Canonical plists of the six `support:*` jobs (not loaded; see its README) |

State: `~/.claude/state/support/{cases,cases-meta,bench,kb-today}.json`; raw cases and the outbox under `~/.cache/support/<school>/{cases,outbox}/`. `loop.mjs send <case>` only prints the send steps; it never sends. The hogwarts side of the scrub gate is `~/hogwarts/scripts/support/scrub-cli.ts` (JSON on stdin).

Database URL, never a file, never printed: reads prefer the read-only role (`SUPPORT_DATABASE_URL_RO`, else Keychain `cf-hogwarts-DATABASE_URL_RO`), then fall back to `SUPPORT_DATABASE_URL` / Keychain `cf-hogwarts-DATABASE_URL`. Writes (`q.sh -w`, `issue-login.mjs apply`, the move script with `apply`, `land-ladder.sh`) need the read-write URL and REFUSE, with no fallback, on a machine that has only the read-only one.
`pg` and `bcryptjs` resolve from the hogwarts checkout (`HOGWARTS_DIR`, default `~/hogwarts`).
Writes need Abdout's literal word (`apply`); sends need `send`; production window after 21:00 Sat–Wed.
