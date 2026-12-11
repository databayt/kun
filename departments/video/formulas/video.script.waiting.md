---
{
  "id": "video.script.waiting",
  "label": {
    "en": "Scripts waiting",
    "ar": "سكربتات تنتظر"
  },
  "icon": "FileText",
  "when": {
    "intent": "list the films waiting for a script or a script sign-off and how the gate took past scripts"
  },
  "route": "plan",
  "subs": [
    "script"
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
      "default": "hogwarts"
    }
  },
  "drive": 0.5,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "due": {
    "weekdays": [
      0
    ]
  },
  "triggers": {
    "en": [
      "films waiting for a script",
      "scripts waiting for a sign off",
      "which films need a script",
      "scripts waiting",
      "the script queue"
    ],
    "ar": [
      "أفلام تنتظر سكربت",
      "سكربتات تنتظر الاعتماد",
      "أي فيلم يحتاج سكربت",
      "طابور السكربتات"
    ]
  },
  "next": [
    "video.stage.script",
    "video.gate.script",
    "video.stage.storyboard"
  ],
  "model": "sonnet",
  "effort": "medium"
}
---

## Task
State the script sub's two numbers for {{login}}: the films waiting for a script (or for its sign-off), and the scripts the gate approved the first time, each with the one move that would raise it.

## Context
- Today: {{today}} · repo {{repo}}
- A film waits for a script when its next stage is research, brief, script or storyboard, or when its script gate is open and undecided.
- A script counts as approved first time when its approval in `project.json → approvals` is at version V001; an approval at a later version means the script was reworked before the gate took it.

## References
- The film list with each next stage: `node ~/.claude/skills/produce/scripts/produce.mjs list --json`
- The gates waiting: `node ~/.claude/skills/produce/scripts/produce.mjs stalled --json` (rows with gate `script`)
- The approvals: `~/media/_projects/<ID>/project.json` of each film
- The stage formulas that move a film on: `video.stage.script`, `video.gate.script`, `video.stage.storyboard`

## Constraints
- Take every number from the ledger and give the film by project ID only, because this repo is public.
- Read only: sign nothing and write no script, because the script gate is the person's yes.
- When a film's history is not in its `project.json`, report UNMEASURED for the first-time figure, because a guessed rate reads as progress.

## Deliverable
- A table: film ID · next stage · hours at the script gate (blank if not waiting).
- Two lines: films waiting for a script, and scripts approved first time out of those approved this month, each with last week's value when it is known.
- The one move for the week, named by its formula.

Done when: both numbers are stated with the films behind them, or marked UNMEASURED with the reason, and the one move is named.
