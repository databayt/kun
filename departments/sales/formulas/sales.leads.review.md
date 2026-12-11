---
{
  "id": "sales.leads.review",
  "label": {
    "en": "Leads this week",
    "ar": "العملاء المحتملون هذا الأسبوع"
  },
  "icon": "ClipboardList",
  "when": {
    "intent": "read the leads sub's two numbers for this week"
  },
  "route": "plan",
  "subs": [
    "leads"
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
    "funnel_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/funnel.mdx"
    }
  },
  "drive": 0.7,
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
      "sourcing review this week",
      "contact gap and shortlist numbers",
      "how is sourcing doing",
      "sourcing line for the review",
      "the sourcing line"
    ],
    "ar": [
      "مراجعة العملاء المحتملين",
      "أرقام العملاء المحتملين هذا الأسبوع",
      "كيف حال العملاء المحتملين",
      "سطر العملاء المحتملين للمراجعة"
    ]
  },
  "next": [
    "sales.leads.gap",
    "sales.shortlist.draw"
  ]
}
---

## Task
State the leads sub's two numbers for this week for {{login}}: the shortlisted leads that have a contact, and the contact gap closed since last week, each with last week's value and the one move that would raise it.

## Context
- Today: {{today}} · repo {{repo}}
- The result number counts schools at SHORTLISTED, or ready to be, that have a verified mobile number or email. The leading number is how many schools without a way to reach them became reachable since the previous census.
- This is the leads line of the weekly sales review, read on Sunday.

## References
- The census: `scripts/crm/.data/contact-gap.json` in hogwarts · the stage counts: `scripts/crm/.data/funnel-gates.json`
- The yield of enrichment runs: `.claude/logs/scrape-runs.log` in kun
- The funnel and its gates: {{funnel_doc_url}}

## Constraints
- Take every number from those files and give its date. When a file is more than a week old, report UNMEASURED for the number it feeds, because a stale figure reads as progress.
- Read only: change nothing in the CRM and send nothing.
- Show schools as CRM record ids only, because this repo is public.

## Deliverable
- Two lines: the result number and the leading number, each with last week's value.
- One line: what moved them, or why they did not move.
- The one move for next week, named by its formula (`sales.leads.gap` or `sales.shortlist.draw`).

Done when: both numbers are stated with last week's values, or marked UNMEASURED with the file date, and the one move is named.
