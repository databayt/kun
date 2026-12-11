---
{
  "id": "business.company.brief",
  "label": {
    "en": "What next?",
    "ar": "ماذا بعد؟"
  },
  "icon": "Compass",
  "when": {
    "intent": "the CEO needs the one next action at company level"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "kun"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.8,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "what should i do next",
      "company status",
      "brief me",
      "where do i spend this week"
    ],
    "ar": [
      "ماذا أعمل بعد",
      "حالة الشركة",
      "لخّص لي"
    ]
  },
  "next": [
    "business.decision.record",
    "business.lane.plan"
  ]
}
---

## Task
Brief the state of the company and name the one action this week that moves cash flow.

## Context
- Repo: {{repo}}
- Today: {{today}}

## References
- The captain skill: `~/.claude/skills/captain/SKILL.md`
- The north star: https://github.com/databayt/kun/blob/main/docs/NORTH-STAR.md

## Constraints
- Read-only: recommend, decide nothing.
- One action, tied to the paying-school number.

## Deliverable
A five-line brief and the single next action, with the reason.

Done when: the brief and the one action are written, each with its source and the reason it moves the paying-school number.
