---
{
  "id": "tech.desktop.review",
  "label": {
    "en": "Kun app this week",
    "ar": "تطبيق كن هذا الأسبوع"
  },
  "icon": "ClipboardList",
  "when": {
    "intent": "read the desktop sub's two numbers: teammates on the current version and machines at full readiness"
  },
  "route": "plan",
  "subs": [
    "desktop"
  ],
  "gate": null,
  "slots": {
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    },
    "repo": {
      "context": "repo",
      "default": "machine"
    }
  },
  "drive": 0.7,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "who is on the current version",
      "kun app versions",
      "machines ready",
      "are the machines up to date",
      "how many machines are ready"
    ],
    "ar": [
      "من على النسخة الحالية",
      "نسخ تطبيق كن",
      "جاهزية الأجهزة",
      "كم جهاز جاهز",
      "حالة أجهزة الفريق"
    ]
  },
  "next": [
    "tech.desktop.fix",
    "tech.desktop.release"
  ]
}
---

## Task
State the desktop sub's two numbers for {{login}}: teammates on the current Kun app version and machines at full readiness, each with the date it was read, and the one move that would raise them.

## Context
- Today: {{today}} · repo {{repo}}
- The current version is the latest published release of the app repo. Readiness is the percent of steps passing on a machine, written by the provision check.
- A teammate's own machine is read only from what it reported; no per-teammate app version is recorded yet.

## References
- The latest release: `gh release view --repo databayt/machine`
- This machine's readiness: `node .claude/skills/provision/scripts/provision.mjs --check --json` (read only), and the state it writes at `~/.claude/state/readiness.json`
- The readiness catalog: `.claude/machine/readiness.json`
- The teammates' last reports: the config-health dashboard issue, read through the health skill (`.claude/skills/health/SKILL.md`)
- The provision skill: `.claude/skills/provision/SKILL.md`

## Constraints
- Run the check with `--check` only, never `--complete`, because completing changes a machine and this order reads.
- Report UNMEASURED for a teammate whose version nobody recorded, because a guessed version reads as progress.
- Name teammates by role or handle only, because this repo is public.

## Deliverable
- Two lines: teammates on the current version, and machines at full readiness, each with its read date.
- The steps failing on most machines, named by id.
- The one move: `tech.desktop.release` if the version lags, or the failing step's fix.

Done when: both numbers are stated with their read dates, or marked UNMEASURED with the reason, and one move is named.
