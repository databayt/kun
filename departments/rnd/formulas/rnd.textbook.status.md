---
{
  "id": "rnd.textbook.status",
  "label": {
    "en": "Textbooks status",
    "ar": "حالة الكتب المدرسية"
  },
  "icon": "BookCheck",
  "when": {
    "intent": "read how many textbook twins are verified and which pages wait"
  },
  "route": "plan",
  "subs": [
    "curriculum"
  ],
  "gate": null,
  "slots": {
    "grade": {
      "ask": "the grade, for example g12",
      "default": "g12"
    },
    "login": {
      "context": "login"
    },
    "repo": {
      "context": "repo",
      "default": "catalog"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.6,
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
      "which twins are verified",
      "twins verified and pages waiting",
      "twin loop status",
      "twins left to convert",
      "pages waiting for adjudication"
    ],
    "ar": [
      "حالة تحويل الكتب",
      "أي الكتب تحققنا منها",
      "الصفحات التي تنتظر الفصل",
      "كم كتابا جاهزا",
      "الكتب المتبقية للتحويل"
    ]
  },
  "next": [
    "rnd.curriculum.convert",
    "rnd.textbook.adjudicate"
  ]
}
---

## Task
State the curriculum sub's two numbers for {{login}}: the textbook twins verified for {{grade}}, and the pages still waiting for adjudication, with the next book the loop will take.

## Context
- Today: {{today}} · repo {{repo}} (the catalog repo, which mirrors the CDN)
- Result number: twins verified, from the twin gate. Leading number: pages waiting for adjudication in the saved queue of each book in progress.
- This is the curriculum line of the weekly rnd review, read on Sunday.

## References
- The textbook skill, its status verb and gate: `.claude/skills/textbook/SKILL.md`
- The twin table: `cd ~/catalog && pnpm twins sd --grade {{grade}} --cdn` and `bash ~/kun/scripts/textbook/loop.sh --status`
- The scores written by the pipeline: `.claude/memory/textbook-scores.json`
- The thresholds: `.claude/engine.json` (`textbook`)

## Constraints
- Count a twin as verified only when the twin gate passes and the live copy shows no drift, because a twin that differs from the CDN is not what the school sees.
- Read only: do not start the loop, transcribe, land a twin or touch any book's pages-md.
- Give agreement scores as they are stored, with the sample they come from; never compare two random samples as a trend.

## Deliverable
- A table per subject: twin verified (yes or no), agreement, pages waiting, drift against the CDN.
- The two numbers and the next book the loop takes.
- One move: which book to convert or adjudicate next, and why.

Done when: every subject of the grade appears in the table with its gate result and its waiting pages, and the two numbers are stated.
