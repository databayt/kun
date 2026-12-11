---
{
  "id": "business.machine.ready",
  "label": {
    "en": "Check machine readiness",
    "ar": "افحص جاهزية الأجهزة"
  },
  "icon": "MonitorCheck",
  "when": {
    "intent": "a teammate's machine needs a readiness read"
  },
  "route": "plan",
  "subs": [
    "rhythm"
  ],
  "gate": null,
  "slots": {
    "login": {
      "ask": "the teammate's login, or 'all' for every machine"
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
      "is the team's machine ready",
      "teammate machine readiness",
      "machines ready check",
      "heal a teammate machine"
    ],
    "ar": [
      "جاهزية أجهزة الفريق",
      "هل جهاز الزميل جاهز",
      "افحص جاهزية الجهاز",
      "أصلح جهاز الزميل"
    ]
  },
  "next": [
    "business.member.onboard"
  ]
}
---

## Task
Read the readiness of {{login}}'s machine against the catalog and list what is failing and who owes the step, so the teammate can work.

## Context
- Teammate: {{login}} · Today: {{today}}
- The result is read only: `--check` changes nothing. A machine that needs fixing is handed to the person or to the Machine app's heal.

## References
- The provision skill and its script: `~/.claude/skills/provision/SKILL.md` (`provision.mjs --check --json`)
- The catalog: `.claude/machine/readiness.json`
- The last result on this Mac: `~/.claude/state/readiness.json`
- Machine records: `machines/` (one file per teammate)
- Accounts and keys go through the account skill: `~/.claude/skills/account/SKILL.md`

## Constraints
- Run `--check` only, because `--complete` installs and fixes things on a computer that belongs to someone.
- Never print an env value, a key or a password; steps that need a code or a CAPTCHA are handed to the person, because they cannot be worked around.
- Keeping the Kun desktop app itself releasable is `desktop` (tech); this reads the teammate's machine.

## Deliverable
- The percent ready and each failing step with its kind (silent, page, request, person).
- Who owes each step.

Done when: the percent ready is stated with every failing step listed and its owner named.
