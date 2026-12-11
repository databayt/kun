---
{
  "id": "business.decision.record",
  "label": {
    "en": "Record a decision",
    "ar": "دوّن قراراً"
  },
  "icon": "BookMarked",
  "when": {
    "intent": "a decision was prepared and needs its journal entry with a review date"
  },
  "route": "plan",
  "subs": [
    "vision"
  ],
  "gate": null,
  "slots": {
    "summary": {
      "ask": "the decision in one line, as it was taken or proposed"
    },
    "decider": {
      "choice": [
        "founder",
        "captain",
        "team"
      ],
      "default": "founder"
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
  "triggers": {
    "en": [
      "journal entry for a call",
      "write the call down",
      "we decided to",
      "entry with a review date"
    ],
    "ar": [
      "دوّن القرار",
      "أضف القرار إلى السجل",
      "قرار جديد بتاريخ مراجعة",
      "ثبّت القرار في السجل"
    ]
  },
  "next": [
    "business.decision.review"
  ]
}
---

## Task
Write the journal entry for this decision: {{summary}}, decided by {{decider}}, so the call is on record with a prediction and a review date and can be graded later.

## Context
- Decision: {{summary}} · decided by {{decider}}
- Today: {{today}}
- The entry is a file in the repo (`.claude/memory/decisions/<date>-<slug>.md`); nothing leaves the repo.

## References
- The decide skill and its entry format: `~/.claude/skills/decide/SKILL.md`
- The decision journal: `.claude/memory/decisions/`
- The premortem skill, for a Type 1 call: `~/.claude/skills/premortem/SKILL.md`
- The canon, for the book and operating move: `docs/CANON.md`

## Constraints
- Classify Type 1 or Type 2 and give a review date: 30 to 90 days for Type 1, 7 to 14 for Type 2, because an entry with no date is never graded.
- A Type 1 entry carries a premortem, because an irreversible call is the one place the failure story pays for itself.
- Record the call as it was made; the decision itself belongs to `ceo`, and this entry does not change it.
- Keep money figures, bank details and names out of the entry text, because the repo is public; name the role or the file.
- Write the file only after the person confirms the entry text, because a journal entry becomes the record the review is judged against.

## Deliverable
- The entry file with type, status, expected outcome, probability and `Reviewed-by` date.
- The one operating move from the canon, with its principle number.

Done when: the entry file exists in `.claude/memory/decisions/` with a `Reviewed-by` date and a stated probability of success.
Stops at: the person's yes on the entry text before the file is written.
