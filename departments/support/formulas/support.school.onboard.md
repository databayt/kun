---
{
  "id": "support.school.onboard",
  "label": {
    "en": "Onboard a school",
    "ar": "أدخل مدرسة جديدة"
  },
  "icon": "School",
  "when": {
    "intent": "a school that said yes needs to go live and start using the product"
  },
  "route": "plan",
  "subs": [
    "success"
  ],
  "gate": null,
  "slots": {
    "school": {
      "ask": "the school's name or CRM record id"
    },
    "repo": {
      "context": "repo",
      "default": "hogwarts"
    },
    "today": {
      "context": "today"
    }
  },
  "drive": 0.7,
  "weight": 1,
  "role": "next",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "onboard a school",
      "school go live",
      "new school setup",
      "start the school",
      "school adoption"
    ],
    "ar": [
      "أدخل مدرسة جديدة",
      "إطلاق المدرسة",
      "تجهيز مدرسة جديدة",
      "تبني المدرسة للنظام"
    ]
  },
  "next": ["support.school.adoption", "support.kb.record"]
}
---

## Task
Take {{school}} from yes to live on {{repo}}: setup, data, training and the first week of use.

## Context
- School: {{school}}
- Repo: {{repo}}
- Today: {{today}}

## References
- The school-support skill: `~/.claude/skills/school-support/SKILL.md`
- The school's config under `scripts/support/schools/`
- The onboarding records of past schools in the company memory

## Constraints
- Reply only in the school's own channel, in its language; never in a public place.
- Touch production only inside the agreed window, after school hours.
- Nothing sent to the school without a person's yes; no personal data outside the CRM.

## Deliverable
- A go-live checklist: each step done, owner, and date.
- The questions the school asked, recorded in the knowledge base.

Done when: the go-live checklist shows each step with an owner and a date, and the questions the school asked are recorded in the knowledge base.

Stops at: the owner's yes before anything is sent to the school.
