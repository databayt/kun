---
{
  "id": "support.school.adoption",
  "label": {
    "en": "Check adoption",
    "ar": "افحص استخدام المدرسة"
  },
  "icon": "Gauge",
  "when": {
    "intent": "check that a school that went live is really using the product"
  },
  "route": "plan",
  "subs": [
    "success"
  ],
  "gate": null,
  "slots": {
    "school": {
      "ask": "the school's domain, as on its CRM record"
    },
    "period": {
      "choice": [
        "week",
        "month"
      ],
      "default": "week"
    },
    "login": {
      "context": "login"
    },
    "today": {
      "context": "today"
    }
  },
  "data": "own",
  "drive": 0.7,
  "weight": 1,
  "role": "next",
  "board": false,
  "record": "none",
  "triggers": {
    "en": [
      "is the school using it",
      "check adoption",
      "school usage after go live",
      "has the school started using it",
      "school activity numbers"
    ],
    "ar": [
      "هل تستخدم المدرسة النظام",
      "افحص استخدام المدرسة",
      "نشاط المدرسة بعد الإطلاق",
      "هل بدأت المدرسة الاستخدام"
    ]
  },
  "next": [
    "support.success.review",
    "support.kb.record"
  ]
}
---

## Task
Check whether the live school {{school}} is really using the product this {{period}}, and say the next step if it is not, so a school that went live does not drift away before it has paid.

## Context
- School domain: {{school}}; period: {{period}}; asked by {{login}}
- Usage comes from `scripts/analytics-usage.ts --school <domain> --period <period>` in hogwarts, a report on attendance, exams and active users.
- Today: {{today}}

## References
- The usage report: `scripts/analytics-usage.ts` in hogwarts
- The school-support skill: `~/.claude/skills/school-support/SKILL.md`
- The go-live checklist this follows: the support.school.onboard formula

## Constraints
- Ask {{login}} before running the usage report, because it reads the production database; when it cannot run, report usage as UNMEASURED and never guess it.
- Run it outside the school day, because a heavy read during lessons can slow the school.
- Draft only: any note to the school is marked DRAFT: not sent, and nothing is sent without a person's yes.
- No names or personal data in the answer; the school is named by its domain only.

## Deliverable
- The usage lines from the report (attendance, exams, active users), or UNMEASURED with the reason.
- A verdict: using it, thin, or silent, with the one fact behind it.
- The next step with its date, and a short draft touch to the school in its language, marked DRAFT: not sent.

Done when: usage (or UNMEASURED), the verdict and the next step with its date are stated, and the touch is drafted.

Stops at: the owner's yes before the usage report reads production and before anything is sent.
