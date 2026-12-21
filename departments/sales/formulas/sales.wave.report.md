---
{
  "id": "sales.wave.report",
  "label": {
    "en": "What the batch did",
    "ar": "ماذا فعلت الدفعة"
  },
  "icon": "BarChart3",
  "when": {
    "intent": "report what the last batch did: reached, delivered, replied"
  },
  "route": "plan",
  "subs": [
    "outreach"
  ],
  "gate": null,
  "slots": {
    "wave": {
      "ask": "the batch to report, or 'last'",
      "default": "last"
    },
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    },
    "journey_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/sales-journey.mdx"
    }
  },
  "drive": 0.8,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "how did the last wave do",
      "last wave results",
      "wave report",
      "what did the wave do",
      "replies to the wave"
    ],
    "ar": [
      "نتيجة الموجة الأخيرة",
      "ماذا فعلت الموجة",
      "تقرير الموجة",
      "كم ردوا على الموجة"
    ]
  },
  "next": [
    "sales.funnel.why",
    "sales.wave.propose"
  ]
}
---

## Task
Report what batch {{wave}} did for {{login}}: how many schools it reached, delivered to and heard back from, and how each variant and segment performed, so the next batch is drawn from evidence.

## Context
- Today: {{today}}
- The ledger of a batch is `scripts/crm/.data/waves/<wave>.json` in hogwarts (events: sent, delivered, replied). The rates, with Wilson 95% intervals, are in `scripts/crm/.data/sales-metrics.json`; refresh it with `pnpm crm:funnel-metrics` (read only, no tokens).

## References
- The metrics file and the batch ledgers named above
- The journey and its metrics: {{journey_doc_url}}

## Constraints
- Quote every rate with its count and interval. At fewer than 10 sends per arm report counts only and name no winner, because the interval is wider than any difference.
- A ledger row holds a contact and a reply text, so never copy a row; use CRM record ids and counts, because this repo is public.
- Read only: send nothing and change no ledger.

## Deliverable
- A table: batch · recipients · reached · delivered · replied, each with its interval.
- One line per variant and per segment with its reply rate and count.
- One line: what to change in the next wave.

Done when: the batch's three counts and their intervals are stated and the one change for the next batch is named.
