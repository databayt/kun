---
{
  "id": "business.usage.read",
  "label": {
    "en": "Read plan usage",
    "ar": "اقرأ استهلاك الخطة"
  },
  "icon": "Gauge",
  "when": {
    "intent": "token and plan usage needs reading against the plan"
  },
  "route": "plan",
  "subs": [
    "finance"
  ],
  "gate": null,
  "slots": {
    "window": {
      "choice": [
        "30 days",
        "90 days"
      ],
      "default": "30 days"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.5,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "token usage against the plan",
      "are we near the plan limit",
      "plan usage report",
      "usage window check"
    ],
    "ar": [
      "استهلاك التوكن مقابل الخطة",
      "قرب حد الخطة",
      "تقرير استهلاك الخطة",
      "نافذة الاستهلاك"
    ]
  },
  "next": [
    "business.month.close"
  ]
}
---

## Task
Read the last {{window}} of token and plan usage against the Max plan and name the one surface worth trimming, so the subscription-only posture holds.

## Context
- Window: {{window}} · Today: {{today}}
- There is no dollar meter: the budget is the 5-hour and weekly windows, one pool shared across Claude Code, chat and Cowork.
- Usage is a cost line: this formula reads it. Changing the engine's model settings is `benchmark` (rnd).

## References
- The economy skill, `audit` mode: `~/.claude/skills/economy/SKILL.md`
- What the fleet is used for: `.claude/scripts/usage.mjs` (`--json`)
- The session surface: `.claude/scripts/preamble.mjs`
- The policy: `docs/TOKEN-ECONOMY.md`

## Constraints
- Read only: report and propose, because a posture change needs a decision with the founder's yes.
- No usage credits and no API-key spend are proposed, because the plan is subscription-only; the capped included credits are the only exception.
- Every number names the script or file it came from.

## Deliverable
- A table: surface, usage, plan window, keep or trim.
- The one change worth making, with the saving in tokens.

Done when: every row of the table names its source and the one recommended change is stated.
