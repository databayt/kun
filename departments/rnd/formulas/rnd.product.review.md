---
{
  "id": "rnd.product.review",
  "label": {
    "en": "Shipped vs asked",
    "ar": "ما شُحن مقابل المطلوب"
  },
  "icon": "ClipboardCheck",
  "when": {
    "intent": "read the product sub's two numbers for this week"
  },
  "route": "plan",
  "subs": [
    "product"
  ],
  "gate": null,
  "slots": {
    "window": {
      "choice": [
        "7",
        "14",
        "30"
      ],
      "default": "7"
    },
    "product": {
      "choice": [
        "hogwarts",
        "mkan",
        "kun",
        "souq",
        "shifa"
      ],
      "default": "hogwarts"
    },
    "login": {
      "context": "login"
    },
    "repo": {
      "context": "repo",
      "default": "kun"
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
  "due": {
    "weekdays": [
      0
    ]
  },
  "triggers": {
    "en": [
      "shipped versus asked",
      "did we ship what we specified",
      "closed features against acceptance",
      "specs shipped as specified",
      "what we shipped against the spec"
    ],
    "ar": [
      "ما شُحن مقابل المطلوب",
      "هل سلّمنا ما وُصف",
      "الميزات المغلقة مقابل القبول",
      "المواصفات المنفذة",
      "ما أُغلق من ميزات مقابل المطلوب"
    ]
  },
  "next": [
    "rnd.idea.capture",
    "rnd.spec.write"
  ]
}
---

## Task
Compare the features closed in the last {{window}} days in {{product}} with what was asked, for {{login}}: how many were shipped as specified, and how many requests were triaged, each with the one move that would raise it.

## Context
- Today: {{today}} · repo {{repo}}
- Result number: closed `type:feature` issues whose acceptance list is fully ticked, over all closed `type:feature` issues in the window. Leading number: ideas and requests filed or triaged in the window.
- This is the product line of the weekly rnd review, read on Sunday.

## References
- Closed features: `gh issue list --repo databayt/{{product}} --label type:feature --state closed --search "closed:>=<date {{window}} days ago>" --json number,title,body,closedAt`
- New requests in the window: the same listing with `--state all` and `created:`
- The idea and spec skills: `.claude/skills/idea/SKILL.md`, `.claude/skills/spec/SKILL.md`
- The issue ledger: `.claude/issues.json`

## Constraints
- A feature counts as shipped as specified only when every acceptance box is ticked or the issue says which criterion was dropped and why, because a closed issue alone proves nothing.
- A closed feature with no acceptance list counts as not specified; list it, do not hide it.
- Read only: reopen and edit nothing, and name issues by number, never people.

## Deliverable
- Two lines: shipped as specified (n of m) and requests triaged (n), each with last window's value if the same command was run then.
- The features that missed their acceptance list, one line each with the unticked criterion.
- One move that would raise the lower number.

Done when: both numbers are stated with the query behind them, and every closed feature of the window is accounted for as shipped as specified or listed as a miss.
