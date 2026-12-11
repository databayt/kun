---
{
  "id": "sales.funnel.why",
  "label": {
    "en": "Why is it slow?",
    "ar": "لماذا التباطؤ؟"
  },
  "icon": "Gauge",
  "when": {
    "intent": "diagnose where the funnel is slow"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    },
    "metrics_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/sales-journey.mdx"
    }
  },
  "drive": 1,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "due": {
    "weekdays": [
      4
    ]
  },
  "triggers": {
    "en": [
      "why is it slow",
      "funnel numbers",
      "funnel bottleneck",
      "where is the funnel stuck",
      "conversion numbers"
    ],
    "ar": [
      "لماذا التباطؤ",
      "أرقام القمع",
      "أين يتعطل القمع"
    ]
  },
  "next": [
    "sales.followup.today",
    "sales.line.pause"
  ]
}
---

## Task
Tell {{login}} why the funnel is slow: the top bottleneck, its lever and one action. Read only.

## Context
- Today: {{today}}
- The numbers are in `~/hogwarts/scripts/crm/.data/sales-metrics.json` (refresh: `pnpm crm:funnel-metrics` in hogwarts): stage counts with Wilson 95% intervals, velocity, the stall clock, variant and segment reply rates, cash (quoted, collected, pipeline) and the ranked bottlenecks, each with a lever.

## References
- Formulas, lever table and the journey: {{metrics_doc_url}}

## Constraints
- Quote every rate with its count and interval. At fewer than 10 sends per arm report counts and intervals only; name no winner.
- Do not send, schedule or edit anything.

## Deliverable
- The top bottleneck in one line with its numbers, the lever the file names for it, and one action for this week.
- One more line: the second bottleneck, if its score is close.

Done when: the top bottleneck, its lever and one action are stated with the counts and intervals behind them.
