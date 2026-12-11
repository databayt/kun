---
{
  "id": "ceo.order.split",
  "label": {
    "en": "Split an order",
    "ar": "قسّم الطلب"
  },
  "icon": "GitFork",
  "when": {
    "intent": "one order touches several departments and has to become a parent issue with one sub-issue each"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "order": {
      "ask": "the order in one or two sentences"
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
  "triggers": {
    "en": [
      "split this order across departments",
      "split this order across",
      "break the order into department tasks",
      "one order several departments",
      "parent issue with a sub-issue per department"
    ],
    "ar": [
      "قسّم الطلب على الأقسام",
      "وزّع الأمر على الأقسام",
      "طلب يمس عدة أقسام",
      "مهمة أم وفرعية لكل قسم"
    ]
  },
  "next": [
    "ceo.scorecard.read"
  ]
}
---

## Task
Split this order across the departments it touches: {{order}}, as a parent issue and one sub-issue per department, each with an owner department and a done-when, so every part has one place and the order can be closed.

## Context
- Order: {{order}} · Today: {{today}}
- Draft only: no issue is created until the person says yes to the split.

## References
- The issue creator and its `--parent` flag: `scripts/issues/ensure.mjs` (read its usage at the top)
- The departments and their cards: `departments/<dept>/pack.json`
- The roster: `departments/team.json`
- The ledger rule: `~/.claude/rules/github-workflow.md`

## Constraints
- Give a department a sub-issue only when its card owns part of the order, and name what it hands to the next one, because a sub-issue with no owner stalls.
- Each sub-issue states its done-when as one observable check, because the accept loop closes issues on evidence.
- Create issues only through `ensure.mjs` and only after the person's yes, because a bare issue misses the ledger labels and cannot be scored.
- Keep amounts and names of people, schools and clients out of the issue text, because the repo is public.

## Deliverable
- The draft: one parent issue and one sub-issue per department, each with title, owner department and done-when.
- The exact `ensure.mjs` commands that would create them, parent first, not run.

Done when: every part of the order sits in exactly one sub-issue draft with an owner department and a done-when.
Stops at: the person's yes on the split before any issue is created.
