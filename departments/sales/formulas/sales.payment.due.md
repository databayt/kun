---
{
  "id": "sales.payment.due",
  "label": {
    "en": "Who owes us",
    "ar": "من عليه دفعة"
  },
  "icon": "CalendarClock",
  "when": {
    "intent": "list what each school owes this month and what is late"
  },
  "route": "plan",
  "subs": [
    "payments"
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
    },
    "rates_url": {
      "value": "https://github.com/databayt/hogwarts/blob/main/src/components/saas-marketing/pricing/rates.ts"
    },
    "journey_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/sales-journey.mdx"
    }
  },
  "drive": 1,
  "weight": 3,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "due this month",
      "instalments due this month",
      "month end due list",
      "what is due by month end",
      "who owes what this month"
    ],
    "ar": [
      "المستحق هذا الشهر",
      "الأقساط المستحقة هذا الشهر",
      "قائمة المستحقات",
      "من عليه كم هذا الشهر"
    ]
  },
  "next": [
    "sales.payment.collect",
    "sales.payment.record"
  ]
}
---

## Task
List what each school owes this month and what is already late for {{login}}, instalment by instalment, so collection starts before the month ends. Read only; draft and send nothing.

## Context
- Today: {{today}} · repo {{repo}}
- An instalment is 25% of the yearly total, due on the last day of four consecutive months.
- The schedule is `scripts/crm/.data/instalments.json` in hogwarts, entered by hand once a deal is signed, and the daily job's `~/.claude/state/sales/today.json` carries a payment row for any instalment late or due within 7 days. When the schedule file is missing there is no schedule: say so and list nothing from memory.

## References
- The schedule and its reader: `scripts/funnel/store.ts` and `scripts/funnel/today.ts` in hogwarts
- The instalment rules, in code: {{rates_url}}
- The journey: {{journey_doc_url}}

## Constraints
- Amounts and dates come only from the schedule; write UNKNOWN when a school has none, because an invented amount is binding once a reminder quotes it.
- An instalment is paid only when the schedule shows `paidAt`; a promise stays "promised".
- Show schools as CRM record ids only, because this repo is public. Reminders are `sales.payment.collect` and recording a payment is `sales.payment.record`.

## Deliverable
- A table: CRM record id · instalment n of 4 · amount and currency · due date · status (late by N days, due in N days, promised, paid).
- One line: cash due this month and cash already late, per currency.
- The rows that need a reminder, ready to hand to `sales.payment.collect`.

Done when: every scheduled instalment due this month or late is on the table with its status and the totals line is stated, or the missing schedule is named.
