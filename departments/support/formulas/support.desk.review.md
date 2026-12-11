---
{
  "id": "support.desk.review",
  "label": {
    "en": "Review the desk",
    "ar": "راجع مكتب الدعم"
  },
  "icon": "ClipboardCheck",
  "when": {
    "intent": "read the desk's two numbers: cases resolved over opened, and replies waiting for a person"
  },
  "route": "plan",
  "subs": [
    "desk"
  ],
  "gate": null,
  "slots": {
    "school": {
      "choice": [
        "alabidae"
      ],
      "default": "alabidae"
    },
    "weeks": {
      "choice": [
        "1",
        "2",
        "4"
      ],
      "default": "2"
    },
    "today": {
      "context": "today"
    },
    "support_doc_url": {
      "value": "https://github.com/databayt/kun/blob/main/content/docs/support.mdx"
    }
  },
  "data": "private",
  "drive": 0.6,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "desk numbers",
      "how did the desk do",
      "support scorecard",
      "how fast the desk responds",
      "resolved over opened"
    ],
    "ar": [
      "أرقام مكتب الدعم",
      "كيف كان أداء المكتب",
      "بطاقة أداء الدعم",
      "زمن الرد الأول",
      "الحالات المحلولة"
    ]
  },
  "next": [
    "support.group.read",
    "support.knowledge.gap"
  ]
}
---

## Task
Read the desk's two numbers for school {{school}} over the last {{weeks}} weeks, cases resolved over cases opened and replies waiting for a person, and name the case that waited longest, so the owner sees where the desk is slow.

## Context
- School: {{school}}; its config is the file of that name in scripts/support/schools. One school per run.
- The scorecard is `node scripts/support/loop.mjs scorecard --weeks {{weeks}}`; it writes `~/.claude/state/support/scorecard.json` (cases, closed, escalated, open, median first reply).
- Replies waiting for a person and SLA at risk come from the latest daily digest, `~/.cache/support/digest-<day>.md`, written by the `support:digest` job.
- Today: {{today}}

## References
- Follow the school-support skill: the ledger and the scorecard.
- The support department: {{support_doc_url}}

## Constraints
- Read-only: run the scorecard and read the digest, and send nothing; the scorecard reads the case store on this Mac, not production.
- Report a number as UNMEASURED with the reason when its file is missing or older than the period; never estimate it, because a made-up number hides a stalled desk.
- A case is named by its case id only; no names, numbers or message text.

## Deliverable
- The two numbers with the weeks they cover: resolved ÷ opened, and replies waiting.
- The median first-reply time and the case id that waited longest.
- One line for the owner: what to clear first.

Done when: both numbers are stated with their dates (or UNMEASURED with the reason), and the case that waited longest is named by its id.
