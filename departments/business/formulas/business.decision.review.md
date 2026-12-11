---
{
  "id": "business.decision.review",
  "label": {
    "en": "Review past decisions",
    "ar": "راجع القرارات السابقة"
  },
  "icon": "History",
  "when": {
    "intent": "decisions whose review date has passed need grading"
  },
  "route": "plan",
  "subs": [
    "vision"
  ],
  "gate": null,
  "slots": {
    "since": {
      "choice": [
        "30 days",
        "90 days",
        "all"
      ],
      "default": "90 days"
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
      "calls due for review",
      "journal review of past calls",
      "did our calls hold",
      "which calls held"
    ],
    "ar": [
      "قرارات حان موعد مراجعتها",
      "راجع سجل القرارات",
      "هل صمدت القرارات",
      "مراجعة القرارات"
    ]
  },
  "next": [
    "business.decision.record"
  ]
}
---

## Task
List the journal decisions whose review date has passed in the last {{since}} and grade each: was the prediction right, and was the decision right whatever the outcome, so the lesson compounds.

## Context
- Window: {{since}} · Today: {{today}}
- The result number is decisions that held at review; the leading number is decisions logged with a review date.

## References
- The decision journal: `.claude/memory/decisions/` (each file has a `Reviewed-by` line and a `Review` section)
- The decide skill, for the entry format and statuses: `~/.claude/skills/decide/SKILL.md`
- The weekly skill, step "Decision-review sweep": `~/.claude/skills/weekly/SKILL.md`

## Constraints
- Grade a decision from evidence in the repo, an issue or a state file, and name it, because a grade without a source is an opinion.
- Say "no evidence yet" and move the review date rather than guess, because a wrong grade teaches the wrong lesson.
- Propose the status change and the lesson; write them to an entry only after the person agrees, because the entry is the company's record.
- Whether to reverse a decision is a call for `ceo`; this review prepares the evidence.

## Deliverable
- A table: decision, due date, held or not, evidence.
- Entries with no review date, listed as the gap in the leading number.
- Proposed lessons, one line each.

Done when: every entry past its review date in the window has a verdict or a new review date in the table.
Stops at: the person's yes before any entry is edited.
