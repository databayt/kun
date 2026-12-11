---
{
  "id": "support.deploy.sweep",
  "label": {
    "en": "Deploy sweep",
    "ar": "فحص النشر"
  },
  "icon": "Activity",
  "when": {
    "intent": "check deploys, uptime and spend across the products"
  },
  "route": "quick",
  "subs": ["incidents"],
  "gate": null,
  "slots": {
    "today": {
      "context": "today"
    }
  },
  "data": "own",
  "drive": 0.4,
  "weight": 1,
  "role": "start",
  "board": true,
  "record": "none",
  "triggers": {
    "en": [
      "deploy sweep",
      "sweep the deploys",
      "are the deploys green",
      "uptime check",
      "production status",
      "check the deploys"
    ],
    "ar": [
      "فحص النشر",
      "افحص النشر",
      "هل النشر سليم",
      "فحص التوفر",
      "حالة الإنتاج",
      "تحقق من النشر"
    ]
  },
  "next": ["support.incident.open", "support.domain.check"]
}
---

## Task
Sweep the deploys, uptime and spend of the databayt products once, and say what is red.

## Context
- Today: {{today}}
- The products are the repos in the department's repo list.

## References
- Follow the monitor skill: one sweep, then escalate anything red.

## Constraints
- Use the monitor skill. This is a read; deploy, restart and change nothing.
- A red item is handed to the incident skill as a question for the owner, not opened on your own.

## Deliverable
- A table: product, deploy, uptime, spend, with a green or red mark.
- The red ones first, each with the one thing to check next.

Done when: every product has a green or red mark and each red one names the next thing to check.
