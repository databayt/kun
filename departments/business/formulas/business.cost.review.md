---
{
  "id": "business.cost.review",
  "label": {
    "en": "Review the costs",
    "ar": "راجع المصروفات"
  },
  "icon": "Wallet",
  "when": {
    "intent": "the spend across infra, tools and the plan needs a look"
  },
  "route": "plan",
  "subs": [
    "vision",
    "finance"
  ],
  "gate": null,
  "slots": {
    "period": {
      "choice": [
        "week",
        "month"
      ],
      "default": "month"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.6,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "review the costs",
      "where does the money go",
      "spend report",
      "cost review",
      "burn check"
    ],
    "ar": [
      "راجع المصروفات",
      "أين تذهب الأموال",
      "تقرير المصروفات",
      "مراجعة التكاليف"
    ]
  },
  "next": [
    "business.usage.read",
    "business.month.close"
  ]
}
---

## Task
Review the {{period}} spend: infra, tools and the Anthropic plan, and name what to cut.

## Context
- Period: {{period}}
- Today: {{today}}

## References
- The costs skill: `~/.claude/skills/costs/SKILL.md`
- The economy skill: `~/.claude/skills/economy/SKILL.md`
- The pricing and runway facts in the company memory

## Constraints
- Stay on the subscription-only posture: no new paid usage credits or API keys without a recorded decision.
- Read only: report and propose; cancel and buy nothing.
- Every number names its source.

## Deliverable
- A short table: item, cost, source, keep or cut.
- The one change worth making this period, with its saving.

Done when: the table lists every cost line with its source and the one change is stated with its saving.
