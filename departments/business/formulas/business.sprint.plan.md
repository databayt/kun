---
{
  "id": "business.sprint.plan",
  "label": {
    "en": "Plan the sprint",
    "ar": "خطّط السبرنت"
  },
  "icon": "CalendarPlus",
  "when": {
    "intent": "the next sprint has no tasks yet or is unbalanced"
  },
  "route": "plan",
  "subs": [
    "rhythm"
  ],
  "gate": null,
  "slots": {
    "sprint": {
      "choice": [
        "next",
        "current"
      ],
      "default": "next"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.8,
  "weight": 1,
  "role": "start",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "plan the next sprint",
      "draft the sprint tasks",
      "generate the sprint",
      "sprint tasks for next sprint"
    ],
    "ar": [
      "خطط السبرنت القادم",
      "ولّد مهام السبرنت",
      "مهام السبرنت القادم",
      "جهّز السبرنت"
    ]
  },
  "next": [
    "business.sprint.check"
  ]
}
---

## Task
Draft the {{sprint}} sprint's tasks as a dry run, so every teammate has work tied to a paying school before the sprint starts.

## Context
- Sprint: {{sprint}} · Today: {{today}}
- `sprint-gen.mjs plan` gathers state at zero tokens, makes one model call, checks the quotas and appends the tasks to `departments/sprint.json`; `--dry-run` prints them without writing.

## References
- The planner: `.claude/scripts/sprint-gen.mjs` (`plan --sprint next|N [--rebalance] [--dry-run]`)
- The sprint file and the mix rules: `departments/sprint.json`, `departments/sprint-policy.json`
- The roster and points: `departments/team.json`
- The mirror to GitHub: `.claude/scripts/sprint.mjs` (`mirror`, without `--create` it only prints)

## Constraints
- Run with `--dry-run` first and show the draft, because the real run writes the sprint file and the mirror creates issues the team sees.
- Apply, and mirror with `--create`, only on the person's yes, because issues reach the whole team.
- Each task keeps its owner, its department and a done-when; the allocation across departments is a call for `ceo`, and this formula drafts it.
- Keep client names and money out of public issue text; a private task goes to the private repo.

## Deliverable
- The dry-run draft: tasks per department and per person against the policy mix.
- The command that applies it.

Done when: the dry-run draft is shown with its counts against the policy, or, after the yes, the sprint file lists the tasks and `sprint.mjs lint` passes.
Stops at: the person's yes before the plan is applied or mirrored.
