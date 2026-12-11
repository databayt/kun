---
{
  "id": "support.success.review",
  "label": {
    "en": "Review success",
    "ar": "راجع نجاح العملاء"
  },
  "icon": "ClipboardCheck",
  "when": {
    "intent": "read the success numbers: schools live and paying, and onboarding steps done per school"
  },
  "route": "plan",
  "subs": [
    "success"
  ],
  "gate": null,
  "slots": {
    "today": {
      "context": "today"
    },
    "metrics_file": {
      "value": "~/hogwarts/scripts/crm/.data/sales-metrics.json"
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
      "schools live and paying",
      "success numbers",
      "how many schools are live",
      "onboarding progress",
      "go live numbers"
    ],
    "ar": [
      "المدارس العاملة والدافعة",
      "أرقام نجاح العملاء",
      "كم مدرسة أطلقنا",
      "تقدم التأهيل",
      "أرقام الإطلاق"
    ]
  },
  "next": [
    "support.school.onboard"
  ]
}
---

## Task
Read the success sub's two numbers, schools live and paying, and onboarding steps done per school, and name the school that is stuck longest, so go-live does not stall unseen between a signed deal and the first instalment.

## Context
- Schools live and paying: the stage counts in {{metrics_file}} (tenant created, in trial, paid), written by the sales metrics job.
- Onboarding steps done: the go-live checklist each support.school.onboard run produces, kept on the school's onboarding issue; where no checklist was recorded, that school's steps are UNMEASURED.
- Today: {{today}}

## References
- The sales metrics file: {{metrics_file}}
- The go-live checklist: the support.school.onboard formula
- The usage report for a live school: the support.school.adoption formula

## Constraints
- Read-only: send nothing and change no stage; a stage moves only through the sales ledger, because it also moves collected cash.
- Report a number as UNMEASURED with the reason when its source is missing or stale; never estimate it, because a made-up number hides a stalled school.
- Schools are named by CRM record id only; no names, numbers or personal data.

## Deliverable
- Schools live and paying, with the date of the metrics file.
- Steps done out of steps total for each school in onboarding, or UNMEASURED.
- The school stuck longest and the one step that blocks it, as a question for the owner.

Done when: both numbers are stated with their source dates (or UNMEASURED with the reason) and the stuck school is named by its record id.
