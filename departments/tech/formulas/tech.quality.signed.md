---
{
  "id": "tech.quality.signed",
  "label": {
    "en": "Blocks with a signed QA",
    "ar": "الكتل الموقعة للجودة"
  },
  "icon": "BadgeCheck",
  "when": {
    "intent": "read the quality sub's number: blocks whose QA a person signed"
  },
  "route": "plan",
  "subs": [
    "quality"
  ],
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "login": {
      "context": "login"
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
      "blocks with a signed qa",
      "qa signoff status",
      "which blocks are signed off",
      "unsigned blocks",
      "qa status"
    ],
    "ar": [
      "الكتل الموقعة",
      "حالة توقيع الجودة",
      "أي كتلة وقّعت",
      "كتل بلا توقيع",
      "حالة اختبار الكتل"
    ]
  },
  "next": [
    "tech.quality.run",
    "tech.web.release"
  ]
}
---

## Task
State which blocks of {{repo}} have a signed QA, which wait for a signature and which are blocked, for {{login}}, so nothing ships on a QA nobody read.

## Context
- Today: {{today}} · repo {{repo}}
- The qa skill opens one issue per block: `qa-signoff` when the run is clean, `qa-blocked` when it is not, each labelled `block:<name>`. A block counts as signed when its issue has the acceptance checklist ticked by a person.
- Where a repo has no such issue yet, that is the answer: no block there has a QA.

## References
- The qa skill and its handoff issue: `.claude/skills/qa/SKILL.md`
- The issues: `gh issue list --repo databayt/{{repo}} --label qa-signoff --state all` and the same for `qa-blocked`
- The block list: `.claude/blocks.json` in the repo

## Constraints
- Read only: sign nothing and tick no checklist, because the signature is a person's.
- Take each state from the issue and give its date, because an old signature on a block that changed since is not a signature.

## Deliverable
- A table: block, state (signed, waiting, blocked, none), issue number, date.
- The number of signed blocks over blocks in the list, and the one block to QA next with `tech.quality.run`.

Done when: every block in the list has a state, or the report says plainly that no QA issue exists yet.
