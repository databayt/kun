---
{
  "id": "business.member.onboard",
  "label": {
    "en": "Onboard a teammate",
    "ar": "أدخل عضواً جديداً"
  },
  "icon": "UserPlus",
  "when": {
    "intent": "a new teammate needs access and a ready machine"
  },
  "route": "plan",
  "subs": [
    "rhythm"
  ],
  "gate": null,
  "slots": {
    "login": {
      "ask": "the teammate's login (the part before @databayt.org)"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.6,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "onboard a teammate",
      "new teammate",
      "add a team member",
      "invite to the team",
      "set up a new member"
    ],
    "ar": [
      "أدخل عضواً جديداً",
      "عضو جديد في الفريق",
      "أضف عضواً",
      "جهّز عضواً جديداً"
    ]
  },
  "next": [
    "business.machine.ready"
  ]
}
---

## Task
Onboard {{login}}: record the request, run the approved errands and check the machine is ready.

## Context
- Teammate: {{login}}
- Today: {{today}}

## References
- The team skill: `~/.claude/skills/team/SKILL.md`
- The onboard-errand skill: `~/.claude/skills/onboard-errand/SKILL.md`
- The provision skill: `~/.claude/skills/provision/SKILL.md`
- The profile skill: `~/.claude/skills/profile/SKILL.md`

## Constraints
- A lead approves each request before any errand runs (GitHub invite, CRM seat, alias, Slack).
- Keys and passwords never go into an issue or a chat; they travel through the keychain.
- Steps that need the person (a code, a CAPTCHA) are handed over, never worked around.

## Deliverable
- A checklist: each errand done, failed or waiting on a person.
- The teammate's machine readiness result and who still owes a step.

Done when: every errand shows done, failed or waiting with its owner, and the machine readiness result is stated.
Stops at: a lead's approval of each request before any errand runs.
