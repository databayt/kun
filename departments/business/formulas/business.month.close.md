---
{
  "id": "business.month.close",
  "label": {
    "en": "Close the month",
    "ar": "أقفل الشهر"
  },
  "icon": "CalendarCheck",
  "when": {
    "intent": "the month's costs, collected cash and runway need to be put on one page"
  },
  "route": "plan",
  "subs": [
    "finance"
  ],
  "gate": null,
  "slots": {
    "month": {
      "ask": "the month to close, as YYYY-MM"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.8,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "close the month",
      "month close",
      "month-end numbers",
      "monthly money report"
    ],
    "ar": [
      "أقفل الشهر",
      "إقفال الشهر",
      "أرقام نهاية الشهر",
      "تقرير الشهر المالي"
    ]
  },
  "next": [
    "business.cost.review"
  ]
}
---

## Task
Close {{month}} on one page: the cost breakdown, what was collected and the months of runway, so the owner sees whether the company stayed solvent.

## Context
- Month: {{month}} · Today: {{today}}
- Runway is read from `.claude/memory/runway.json`; collected cash from `payments.json` in hogwarts `scripts/crm/.data/`, the file `sales.payment.record` writes. When a file is missing or stale, the line says UNMEASURED and names the file that should hold it.
- Invoices due in 30 days are UNMEASURED: no invoice file or generator exists yet.

## References
- The cost breakdown: the costs skill, `~/.claude/skills/costs/SKILL.md`
- Plan usage: the economy skill, `~/.claude/skills/economy/SKILL.md`
- Runway and burn: `.claude/memory/runway.json` (its `last_updated` and notes say how fresh it is)
- Collected cash: hogwarts `scripts/crm/.data/payments.json`
- The month's accepted work and shares: `.claude/scripts/ledger.mjs` (`statement`, read only)

## Constraints
- Every figure names its file and the date of that file, because a stale number read as current misleads the decision.
- Never fill a gap with an estimate; write UNMEASURED and the file that should hold it, because a guessed runway is worse than none.
- Read only: updating `runway.json` is proposed as a diff and applied only on the founder's yes, because it is the file the weekly review trusts.
- Keep amounts, bank details and salaries out of any public place; the page goes to the owner or the private repo.
- Collecting one school's instalment is `payments` (sales); this page only reads what was collected.

## Deliverable
- One page: costs by service, collected, runway in months, each with source and date.
- The lines marked UNMEASURED and the file that would fix each.
- A proposed `runway.json` update, if the numbers moved.

Done when: the page has costs, collected and runway for the month, each with a source and a date or the word UNMEASURED.
Stops at: the founder's yes before `runway.json` is changed.
