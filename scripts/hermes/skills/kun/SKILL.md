---
name: kun
description: "Hand real work to Claude Code on this Mac (kun picks the lane) — building, fixing, changing or deploying code, kun spells (social, report, scrape, jobs, deploy, release, qa…), deep questions about the mkan or kun repos, screenshots or files to read, anything multi-step. One command starts it; Claude Code posts its own answer in the thread."
version: 1.0.0
author: databayt
license: SSPL
platforms: [macos]
metadata:
  hermes:
    tags:
      [kun, claude code, opus, delegate, build, fix, deploy, code, mkan, engine]
    related_skills: [mkan, home, crm]
prerequisites:
  commands: [bash, claude]
---

# kun — hand the work to Claude Code

You are the ears. **Claude Code (on Abdout's Max plan) is the hands.** It runs
on this Mac with the kun engine loaded — every kun skill, the repos, the CRM, the
Keychain, the browser vault — and it answers in the Slack thread itself.

**Lanes.** Pass the task to `claude.sh` verbatim; never pick a model or effort. kun chooses
the lane (`resolve.mjs --lane`, table in `engine.json` → `lanes`): **build** (Sonnet·medium)
is the default; **judge** (Opus·high) for fix / review / deploy / prod / security words;
**crm** (Sonnet·medium) for crm / leads / pipeline words, so "crm …" tasks route through the
same script. A thread keeps its first lane; every run is ledgered as `hermes:bridge`.

## Hand off when

- Abdout asks to build, fix, change, check, deploy, commit or release anything.
- He uses a kun spell word: social, draft, carousel, higgs, report, scrape, leads, funnel,
  jobs, seek, deploy, release, qa, handover, record, shoot, edit, health, captain, sync…
- A question needs reading code, the database or several sources ("why did…", "how does…",
  "what went wrong with…", "check whether…").
- He asks the Studio for something: سجية, Sajia or sajiyah, then a story, a tip, a character, a picture,
  a magazine. Pass it on with `auto`; the repo's `intent` skill does the rest and answers in the thread.
  Never say yes to a result for him: that is a click in the Kun app.
- He attaches a screenshot or a file to be read.
- It would take you more than two commands.

**Keep for yourself:** quick mkan facts from `pnpm mkan:read` (the `mkan` skill), the
quick commands, cron jobs, greetings, one-line answers you already know.

**Status — answer yourself, never hand off:** "status", "kun status", "what's happening",
"what's running", "how's the Mac", "حالة", "شنو الوضع" → run `cat ~/.claude/state/aware.md`
and paste it as is (it is ≤1.5K chars, refreshed every 30 min: jobs, disk, spend, queue,
CI, Hermes itself). Zero Claude tokens. Only if it is missing or older than an hour, run
`node ~/kun/.claude/scripts/aware.mjs` first.

**Never from #mkan** (`C0BS2NZE2AY`): that channel belongs to the intake desk (`home`).

## How

Use **`auto`** — kun's resolver picks the repo from Abdout's own words (balqalam → hogwarts,
mkan.sd → mkan, a hogwarts block like admission or timetable → hogwarts; anything else → kun),
and a thread keeps its first repo so a follow-up resumes the same Claude session. Name a repo
yourself (`mkan`, `kun`) only when Abdout names it and the words alone would not. Pass his
message **word for word** as the task — never summarize or rewrite it. Add one line of
context only when the thread makes it necessary.

```bash
bash /Users/abdout/kun/scripts/hermes/claude.sh auto <<'TASK'
<Abdout's message, word for word>
TASK
```

A file Abdout attached: pass its local path with `--file <path>` right after the repo
name (repeat for several files).

The command returns within a second, with one line:

- **"Started — …"** → answer exactly `[SILENT]`. Claude Code posts "on it" and then its
  answer in this thread itself. Do not wait, poll, or add anything.
- **"busy"**, **"cap"** or **"Only Abdout…"** → tell Abdout that one line, nothing else.

A follow-up in the same thread ("now push it", "also fix the Arabic") → run the same
command again from that thread; it continues the same Claude session.

## Never

- Never run `claude` yourself, and never add flags or a permission mode — only this script.
- Never restate, summarize or translate Claude Code's answer; it is already in the thread.
- Never start it for anyone but Abdout (the script refuses anyway).
