---
{
  "id": "sales.jobs.apply",
  "label": {
    "en": "Apply to opportunities",
    "ar": "قدّم على الفرص"
  },
  "icon": "Briefcase",
  "when": {
    "intent": "new jobs, gigs or grants are waiting to be applied to"
  },
  "route": "plan",
  "subs": [
    "jobs"
  ],
  "gate": null,
  "slots": {
    "track": {
      "choice": [
        "jobs",
        "gigs",
        "tenders",
        "grants"
      ],
      "default": "jobs"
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
  }
}
---

## Task
Find the best open {{track}} for Abdout and prepare the applications.

## Context
- Track: {{track}}
- Today: {{today}}

## References
- The jobs skill: `~/.claude/skills/jobs/SKILL.md`
- The seek skill: `~/.claude/skills/seek/SKILL.md`

## Constraints
- Opportunities someone posted only; never cold-contact a client from this lane.
- Tailor each application from the real profile and documents; never invent experience.
- Nothing is sent without Abdout's yes; follow-ups are logged.

## Deliverable
- A ranked list: opportunity, fit, deadline, and the prepared application.
- What was sent after his yes and what is waiting for replies.
