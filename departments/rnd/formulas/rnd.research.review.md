---
{
  "id": "rnd.research.review",
  "label": {
    "en": "Research this week",
    "ar": "البحث هذا الأسبوع"
  },
  "icon": "ClipboardList",
  "when": {
    "intent": "read the research sub's two numbers for this week"
  },
  "route": "plan",
  "subs": [
    "research"
  ],
  "gate": null,
  "slots": {
    "findings_url": {
      "value": "https://github.com/databayt/kun/tree/main/.claude/memory/decisions"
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
  "drive": 0.6,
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
      "did research change a decision",
      "findings behind our decisions",
      "how is research doing",
      "research findings log",
      "decisions that cite research"
    ],
    "ar": [
      "هل غيّر البحث قرارا",
      "نتائج البحث خلف القرارات",
      "كيف حال البحث",
      "سجل نتائج البحث",
      "قرارات استندت للبحث"
    ]
  },
  "next": [
    "rnd.market.scan",
    "rnd.competitor.teardown"
  ]
}
---

## Task
State the research sub's two numbers for this week for {{login}}: the decisions that cite a research finding, and the customer conversations held, each with last week's value where a record exists, and the one move that would raise it.

## Context
- Today: {{today}} · repo {{repo}}
- Findings are the research jobs closed on the `dept:rnd` + `sub:research` issues of databayt/kun; decisions are the files in the decisions folder. Neither carries a field that links a decision to a finding, and no file counts customer conversations: until one does, say UNMEASURED for that number and name what would measure it.
- This is the research line of the weekly rnd review, read on Sunday.

## References
- Decisions: {{findings_url}}
- Closed research issues: `gh issue list --repo databayt/kun --label dept:rnd --label sub:research --state closed --limit 30`
- The learn skill, where patterns from repos and history are stored: `.claude/skills/learn/SKILL.md`
- Sales and support own the conversations: `departments/sales/pack.json`, `departments/support/pack.json`

## Constraints
- Count a decision as citing a finding only when its text names the issue or the finding, because a guess would inflate the number the whole sub is judged on.
- Never print a number without its source; a number with no source is UNMEASURED.
- Read only: change no decision and no issue.

## Deliverable
- Two lines: the result number and the leading number, each a value or UNMEASURED, with the source or the missing record.
- The research jobs closed this week, one line each, and whether a decision cites it.
- One move that would raise the lower number.

Done when: both numbers are stated as a value with its source or as UNMEASURED with the record that would measure it, and the week's closed research jobs are listed.
