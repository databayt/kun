---
{
  "id": "ceo.week.allocate",
  "label": {
    "en": "Allocate the week",
    "ar": "وزّع الأسبوع"
  },
  "icon": "CalendarRange",
  "when": {
    "intent": "the week's effort has to be split across the eight departments, tied to active paying schools"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "week": {
      "choice": [
        "this",
        "next"
      ],
      "default": "this"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.9,
  "weight": 1,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "allocate the week across departments",
      "where should the week go",
      "who gets the week's focus",
      "split the week between departments"
    ],
    "ar": [
      "وزّع الأسبوع على الأقسام",
      "أين يذهب أسبوعنا",
      "أي قسم له أولوية الأسبوع",
      "قسّم جهد الأسبوع بين الأقسام"
    ]
  },
  "next": [
    "ceo.order.split",
    "business.sprint.plan"
  ]
}
---

## Task
Propose where the {{week}} week goes across the eight departments, each share tied to the number of active paying schools, so the team starts the week on the work closest to revenue.

## Context
- Week: {{week}} · Today: {{today}}
- The company's drive is cash flow first; when two allocations tie, the one closer to revenue wins.
- This is a proposal: nothing is filed, posted or assigned until the person says yes.

## References
- The weekly skill, its Sunday plan: `~/.claude/skills/weekly/SKILL.md`
- The captain skill, company state and the next action: `~/.claude/skills/captain/SKILL.md`
- The sprint and the roster: `departments/sprint.json`, `departments/team.json`
- The live state: `~/.claude/state/aware.md`
- The North Star: `docs/NORTH-STAR.md`

## Constraints
- Read and propose only, because the allocation changes what every department does this week and the person owns that call.
- This is not `business.sprint.plan` (that turns an approved allocation into sprint tasks) and not `business.company.brief` (that states where the company is); this formula chooses the split between departments.
- Give each department one line: its share, the one outcome it serves, and what it drops, because a split with no cost named is a wish list.
- Take a department's number from its card's metric, and write UNMEASURED where none can be read, because a guessed number steers the week wrongly.
- Keep amounts and names of people, schools and clients out of the text, because the repo is public; name roles and files.

## Deliverable
- A table of the eight departments: share of the week, the outcome it serves, what it drops.
- The one allocation to approve, with the reason it is closest to revenue.
- The handoff: the approved split goes to `business.sprint.plan`; a multi-department order goes to `ceo.order.split`.

Done when: every one of the eight departments has a share and an outcome, and the proposal names the one call the person must make.
Stops at: the person's yes on the allocation before any task is created or posted.
