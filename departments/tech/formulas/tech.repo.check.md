---
{
  "id": "tech.repo.check",
  "label": {
    "en": "Is it green?",
    "ar": "هل هو سليم؟"
  },
  "icon": "ShieldCheck",
  "when": {
    "intent": "the repo is about to ship and needs the pre-ship gate"
  },
  "route": "plan",
  "gate": null,
  "slots": {
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.8,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "pre-ship check",
      "is it green",
      "check the repo",
      "ready to ship"
    ],
    "ar": [
      "افحص قبل الشحن",
      "هل هو سليم",
      "فحص المستودع"
    ]
  },
  "next": ["tech.infra.deploy", "tech.quality.run", "tech.web.release"]
}
---

## Task
Run the pre-ship gate on {{repo}}: typecheck, build, tests; report ready or blocked with the reason.

## Context
- Repo: {{repo}}
- Today: {{today}}

## References
- The check skill: `~/.claude/skills/check/SKILL.md`
- Stack floor: https://github.com/databayt/kun/blob/main/docs/STACK.md

## Constraints
- Fix only mechanical errors the gate names; anything larger becomes an issue.
- Never commit from this order, because the check only reads the tree and a commit would hide what it found.

## Deliverable
READY TO SHIP or BLOCKED, with the first failing command and its error.

Done when: the verdict is stated, and a BLOCKED one names the first failing command with its error.
