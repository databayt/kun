---
{
  "id": "sales.deal.review",
  "label": {
    "en": "Deals to close",
    "ar": "صفقات للإغلاق"
  },
  "icon": "Handshake",
  "when": {
    "intent": "review the open deals and what each needs to close"
  },
  "route": "plan",
  "subs": [
    "deals"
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
    "journey_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/sales-journey.mdx"
    },
    "crm_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/crm.mdx"
    }
  },
  "drive": 1,
  "weight": 2,
  "role": "next",
  "board": false,
  "record": "none",
  "due": {
    "weekdays": [
      2
    ]
  },
  "triggers": {
    "en": [
      "open deals review",
      "deals to close",
      "what does each deal need",
      "open deals and next steps",
      "pipeline line this week"
    ],
    "ar": [
      "مراجعة الصفقات المفتوحة",
      "صفقات للإغلاق",
      "ماذا تحتاج كل صفقة",
      "الصفقات المفتوحة"
    ]
  },
  "next": [
    "sales.sprint.close",
    "sales.trial.check",
    "sales.quote.school"
  ]
}
---

## Task
Review the open deals for {{login}}: every school past discovery and not yet paying, what each needs next, and which are nearest to closing, so the week's effort goes to the cash that is closest.

## Context
- Today: {{today}} · repo {{repo}}
- A deal is a school at DEMO, TRIAL, PILOT or quoted. Quoted and pipeline SAR are in the `cash` block of `scripts/crm/.data/sales-metrics.json` in hogwarts.
- This is the pipeline line of the weekly review, read on Tuesday.

## References
- The numbers: `scripts/crm/.data/sales-metrics.json` (stages, cash)
- The deals on the board, through the funnel agent: `.claude/agents/funnel.md`
- The journey: {{journey_doc_url}} · the CRM: {{crm_doc_url}}

## Constraints
- Read only: change nothing in the CRM and send nothing.
- Amounts come only from the quote or the contract on the deal; write UNKNOWN when there is none, because an invented total misleads the week's choice.
- Show schools as CRM record ids only, because this repo is public.

## Deliverable
- A table, nearest to payment first: CRM record id · stage · SAR quoted or UNKNOWN · days in stage · what it needs next.
- One line: quoted SAR and pipeline SAR.
- The three deals to close this week and the formula each runs next.

Done when: every open deal is on the table with its next need, and the totals line carries the file's date.
