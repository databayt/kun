---
{
  "id": "support.domain.check",
  "label": {
    "en": "Domain health",
    "ar": "صحة النطاقات"
  },
  "icon": "Globe",
  "when": {
    "intent": "check domain expiry, DNS and mail health"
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
      "domain health",
      "check the domains",
      "domain expiry",
      "dns check",
      "mail health",
      "which domains need renewing"
    ],
    "ar": [
      "صحة النطاقات",
      "افحص النطاقات",
      "انتهاء النطاقات",
      "فحص DNS",
      "صحة البريد",
      "أي نطاق يحتاج تجديدا"
    ]
  },
  "next": ["support.incident.open", "support.deploy.sweep"]
}
---

## Task
Check the company domains once: expiry, renewal, DNS and mail records, and say what needs renewing first.

## Context
- Today: {{today}}

## References
- Follow the domains skill: expiry, auto-renew, DNS and the inbox checks.

## Constraints
- Use the domains skill and stop at its gate. This is a read; renew, buy and change nothing.
- Never print a key or a password.

## Deliverable
- A table: domain, expiry date, auto-renew, mail records, with a green or red mark.
- What needs renewing or fixing first, as a question for the owner.

Done when: every domain has its expiry, auto-renew and mail records marked green or red, and the first renewal or fix is posed as a question to the owner.
