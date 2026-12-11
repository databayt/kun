---
{
  "id": "video.render.waiting",
  "label": {
    "en": "Renders waiting",
    "ar": "مونتاج ينتظر"
  },
  "icon": "Clapperboard",
  "when": {
    "intent": "list the films waiting for an edit or a render and how masters did at media QA"
  },
  "route": "plan",
  "subs": [
    "edit"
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
      "renders waiting",
      "films waiting for a render",
      "films waiting for the edit",
      "the render queue",
      "masters not yet rendered"
    ],
    "ar": [
      "أفلام تنتظر الإخراج",
      "نسخ تنتظر الريندر",
      "أفلام تنتظر المونتاج",
      "طابور المونتاج"
    ]
  },
  "next": [
    "video.stage.render",
    "video.stage.edit",
    "video.stage.qa"
  ],
  "model": "sonnet",
  "effort": "medium"
}
---

## Task
State the edit sub's two numbers for {{login}}: the renders waiting, and the masters that passed media QA the first time, each with the one move that would raise it.

## Context
- Today: {{today}} · repo {{repo}}
- A render waits when a film's next stage (or a variant's) is visual, edit or render and everything it needs is ready: the signed script, the locked look, the footage and the audio package.
- A master passes the first time when the `media-qa` agent's first verdict on it is pass; a fail sends the film back to the stage the report names. The ledger records the latest verdict, so a rate beyond it needs each film's `09-quality/qa-report.md`.

## References
- The film list with each next stage: `node ~/.claude/skills/produce/scripts/produce.mjs list --json`
- One film's grid of variants and stages: `node ~/.claude/skills/produce/scripts/produce.mjs status <ID> --json`
- The QA reports: `~/media/_projects/<ID>/09-quality/qa-report.md`
- The formulas that move a film on: `video.stage.edit`, `video.stage.render`, `video.stage.qa`

## Constraints
- Take every number from the ledger and the QA reports, and show films by project ID only, because this repo is public.
- Read only: render nothing and judge no master, because the QA verdict is `media-qa`'s and the approval is a person's.
- Where a first verdict is not recoverable, report UNMEASURED for the first-time figure, because the latest verdict alone overstates it.

## Deliverable
- A table: film ID · variant · stage waiting · what it waits for (look, footage, audio) · last QA verdict.
- Two lines: renders waiting, and masters that passed QA first time out of those checked, with last week's value when it is known.
- The one move for the week, named by its formula.

Done when: both numbers are stated with the films behind them, or marked UNMEASURED with the reason, and the one move is named.
