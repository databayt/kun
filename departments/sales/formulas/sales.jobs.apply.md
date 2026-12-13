---
{
  "id": "sales.jobs.apply",
  "label": {
    "en": "Reach out for Databayt",
    "ar": "تواصل باسم داتابيت"
  },
  "icon": "Briefcase",
  "when": {
    "intent": "opportunities for Databayt are waiting for an application, a bid or a first message"
  },
  "route": "plan",
  "subs": [
    "jobs"
  ],
  "gate": null,
  "slots": {
    "role": {
      "choice": [
        "clients",
        "tenders",
        "partners",
        "contracts",
        "grants",
        "programmes",
        "investors",
        "perks",
        "press",
        "talent",
        "scout"
      ],
      "default": "contracts"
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
      "apply for jobs",
      "find work",
      "any new gigs",
      "tenders to apply",
      "grants open"
    ],
    "ar": [
      "قدّم على وظائف",
      "ابحث عن عمل",
      "فرص جديدة",
      "مناقصات للتقديم",
      "منح مفتوحة"
    ]
  },
  "next": [
    "sales.jobs.followup"
  ]
}
---

## Task
Find the best open opportunities for Databayt in the role {{role}} and prepare what each one needs: an application, a bid packet, a pitch or a first message.

## Context
- Role: {{role}}
- The roles: clients · tenders · partners · contracts · grants · programmes · investors · perks · press · talent · scout (one page each in the app's docs: Sales → Opportunities).
- Today: {{today}}

## References
- The jobs skill: `~/.claude/skills/jobs/SKILL.md`
- The seek skill: `~/.claude/skills/seek/SKILL.md`

## Constraints
- Databayt only: the founder's own job search runs in his own Seek instance, not here. A school or business lead we go and find is Leads.
- Write from Databayt's real facts (portfolio, products, entity papers); never invent a number, a client or a credential.
- Nothing is sent without the founder's yes, a tender or a term sheet is submitted by a person, and anyone who says stop is never contacted again.

## Deliverable
- A ranked list: opportunity, fit, deadline, and the prepared application.
- What was sent after his yes and what is waiting for replies.

Done when: the ranked list is in the reply with a prepared application for each match, and nothing was sent before the founder's yes.
