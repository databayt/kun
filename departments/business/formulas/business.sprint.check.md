---
{
  "id": "business.sprint.check",
  "label": {
    "en": "Check the sprint",
    "ar": "افحص السبرنت"
  },
  "icon": "ListChecks",
  "when": {
    "intent": "the sprint's accepted tasks need reading against the plan"
  },
  "route": "plan",
  "subs": [
    "rhythm"
  ],
  "gate": null,
  "slots": {
    "sprint": {
      "choice": [
        "current",
        "previous"
      ],
      "default": "current"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.7,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "sprint progress",
      "accepted against planned",
      "how is the sprint going",
      "sprint check"
    ],
    "ar": [
      "تقدم السبرنت",
      "المقبول مقابل المخطط",
      "كيف يسير السبرنت",
      "فحص السبرنت"
    ]
  },
  "next": [
    "business.team.read"
  ]
}
---

## Task
Read the {{sprint}} sprint: how many of its planned tasks are accepted, which are stuck and why, so the next move goes to the biggest stall.

## Context
- Sprint: {{sprint}} · Today: {{today}}
- The result number is sprint tasks accepted divided by planned; accepted means the accept loop closed the issue on evidence.

## References
- The sprint file: `departments/sprint.json` and `.claude/scripts/sprint.mjs current`
- The accept loop: `.claude/scripts/accept.mjs` (`--dry-run` is a read-only probe)
- The ledger: `.claude/scripts/ledger.mjs scores`, read only
- The live state: `~/.claude/state/aware.md`

## Constraints
- Read only: run accept with `--dry-run` and the ledger without `--write`, because a real accept closes issues and mints points.
- Count a task accepted only when its issue carries the verdict, because a closed issue without evidence is not accepted.
- Do not move, reassign or close a task; a re-plan goes through the sprint planner, and a change of priority is for `ceo`.

## Deliverable
- Accepted over planned, per department.
- The tasks in review, in progress and blocked, each with what is missing.
- The one stall worth acting on this week.

Done when: the accepted-over-planned figure is stated with the sprint dates and every task not accepted has a one-line reason.
